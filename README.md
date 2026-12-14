# Aero Guardian

SaaS para empresas de segurança patrimonial: os clientes acompanham as rondas de
drone do seu imóvel ao vivo, recebem alertas e consultam as gravações.

O drone é pilotado por uma pessoa com o DJI Pilot 2. O controle remoto se
conecta a esta plataforma pela [DJI Cloud API](https://developer.dji.com/doc/cloud-api-tutorial/en/).

## Estado atual

Pronto e testado localmente:

- Autenticação por sessão, papéis (`platform_admin`, `company_admin`, `pilot`, `client`).
- Isolamento entre empresas no banco (Row Level Security).
- Integração com o controle: registro, credenciais de broker por controle,
  pareamento da aeronave, telemetria, comando de transmissão (WebRTC/WHIP e RTMP).
- Página do piloto (webview do Pilot 2) com teste de transmissão.
- Stack docker completa e simulador de controle para testar sem drone.
- Terraform da infraestrutura AWS (validado, ainda não aplicado).

Ainda não feito: validação com o hardware real, cadastro de clientes, rotas de
bairro, rondas, gravação, notificações. O PWA do cliente tem só login.

## Estrutura

| Caminho           | Conteúdo                                                                |
| ----------------- | ----------------------------------------------------------------------- |
| `apps/api`        | API (Fastify), schema e migrations (Drizzle), integração MQTT com a DJI |
| `apps/pilot`      | Página aberta dentro do DJI Pilot 2                                     |
| `apps/web`        | PWA do cliente e painel da empresa                                      |
| `packages/shared` | Schemas Zod e validação de CPF/CEP usados pela API e pelo PWA           |
| `infra/compose`   | Stack de produção: Caddy, API, Mosquitto, MediaMTX, Postgres            |
| `infra/terraform` | AWS: EC2, S3, CloudFront, Route 53, ECR, IAM                            |

## Desenvolvimento

Requisitos: Node 24 (`nvm use`), pnpm 10 (via corepack), Docker.

```sh
pnpm install
pnpm --filter @aero/shared build
pnpm typecheck
pnpm test          # os testes da API sobem um Postgres real via Testcontainers
```

### Stack local

```sh
pnpm --filter @aero/web build && pnpm --filter @aero/pilot build
./infra/compose/gen-env.sh localhost
docker compose -f infra/compose/docker-compose.yml up -d --build

# empresa, administrador e piloto de teste
docker compose -f infra/compose/docker-compose.yml run --rm \
  -e SEED_ADMIN_PASSWORD='<senha>' -e SEED_PILOT_PASSWORD='<senha>' \
  api node dist/db/seed.js "Empresa Local" admin@local.test piloto@local.test
```

Endereços: `http://app.localhost` (PWA do cliente), `http://pilot.localhost` (página do
piloto), `http://api.localhost`, `http://media.localhost`, `http://hls.localhost`,
`ws://mqtt.localhost`. Usa as portas 80, 443, 1935 e 8189.

Depois de alterar o front, rode o build de novo; o Caddy serve a pasta `dist`.

### Testar no celular ou no controle, na mesma rede Wi-Fi

```sh
rm infra/compose/.env                       # só em ambiente de teste
./infra/compose/gen-env.sh lan 192.168.1.50 # IP desta máquina na rede
docker compose -f infra/compose/docker-compose.yml up -d
```

Os endereços passam a ser `http://app.192.168.1.50.nip.io` e equivalentes. É HTTP
puro: serve para navegar e para o teste de transmissão, mas instalação do PWA e
notificações push exigem HTTPS.

### Teste ponta a ponta sem drone

O simulador faz o papel do controle: registra-se, conecta no broker, publica
telemetria e, ao receber `live_start_push`, envia um vídeo de teste com `ffmpeg`.

```sh
SIM_EMAIL=piloto@local.test SIM_PASSWORD='<senha>' pnpm --filter @aero/api e2e
```

Para ver a página do piloto no navegador: `http://pilot.localhost/?mock=SIMRC0000001,SIMAC0000001`.

O simulador segue o protocolo documentado, não o firmware real. Passar nele não
substitui o teste com o controle.

## Validação com o hardware (pendente)

Antes de construir as rondas, três pontos precisam ser confirmados com o
RC Plus 2 e o Matrice 4TD:

1. **Broker.** A documentação do Pilot 2 só cita `tcp://` e `ws://` para MQTT.
   Testar nesta ordem: `wss://mqtt.<domínio>` (padrão), `ws://`, e por último
   `tcp://` na porta 1883 (`compose.plain-mqtt.yml` + `enable_plain_mqtt` no
   Terraform). A última opção trafega sem criptografia.
2. **WHIP.** O exemplo de URL da DJI tem o formato do servidor SRS. Confirmar que
   o controle publica no endpoint WHIP do MediaMTX. Se não, usar RTMP.
3. **Telemetria.** Anotar os valores reais de `mode_code` (solo, voo, pouso) e de
   `live_capacity` (câmeras wide, zoom e térmica).

Roteiro: subir a stack num domínio com HTTPS, preencher `DJI_APP_ID`,
`DJI_APP_KEY` e `DJI_APP_LICENSE` no `.env`, e no Pilot 2 abrir
`https://pilot.<domínio>` como plataforma de terceiros. Entrar como piloto e usar
"Teste de transmissão".

## Infraestrutura

```sh
cd infra/terraform
cp backend.hcl.example backend.hcl        # bucket de state criado à mão, uma vez
cp terraform.tfvars.example terraform.tfvars
terraform init -backend-config=backend.hcl
terraform plan
```

Com dois estágios quando a zona DNS é criada pelo Terraform: primeiro tudo que
não depende de DNS, depois, com os registros NS delegados no registrador, o
certificado e o CloudFront (`terraform apply` sem `-target`).

Primeiro deploy, sem GitHub Actions: construir a imagem (`--platform linux/arm64`),
enviar ao ECR, sincronizar `apps/web/dist` no bucket web e `apps/pilot/dist` +
`infra/compose` no bucket de artefatos, e rodar `infra/compose/deploy.sh` na
instância via SSM. O workflow `deploy.yml` faz o mesmo.

Na instância, os segredos ficam em `/opt/aero/compose/.env`, gerado uma vez com
`gen-env.sh <domínio>`. `CPF_ENC_KEY` não pode ser perdida: sem ela os CPFs
armazenados ficam ilegíveis. Guarde uma cópia fora da instância.

## Decisões que valem saber

- **Dois listeners HTTP.** A porta 3000 é pública (atrás do Caddy). A 3001 só
  existe na rede do compose e recebe os callbacks de autenticação do broker e do
  servidor de mídia.
- **Broker sem estado próprio.** Cada login e cada checagem de tópico do
  Mosquitto é respondida pela API. Um controle só usa tópicos do seu número de
  série e das aeronaves pareadas com ele.
- **Tokens de mídia assinados.** Publicar ou assistir a um stream exige um token
  HMAC com caminho, ação e validade. Como não dependem de estado, reiniciar a
  API não derruba uma transmissão em curso.
- **RLS.** A API conecta como `aero_app`, sem privilégio para ignorar as
  políticas. Cada transação declara a empresa (`withTenant`) ou o escopo de
  sistema (`asSystem`). Um teste falha se alguma tabela nova ficar sem RLS.
