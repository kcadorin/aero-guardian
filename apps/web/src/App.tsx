import type { Role } from "@aero/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { ApiError, api, type SessionUser } from "./api";
import { Patrol } from "./Patrol";

const ROLE_LABEL: Record<Role, string> = {
  platform_admin: "Administrador da plataforma",
  company_admin: "Administrador da empresa",
  pilot: "Piloto",
  client: "Cliente",
};

interface Device {
  sn: string;
  kind: "gateway" | "aircraft";
  model: string | null;
  gatewaySn: string | null;
  lastSeenAt: string | null;
}

function useSession() {
  return useQuery({
    queryKey: ["session"],
    queryFn: async () => {
      try {
        return (await api<{ user: SessionUser }>("/auth/me")).user;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      }
    },
    retry: false,
  });
}

function Wordmark() {
  return (
    <span className="flex items-center gap-2.5">
      <svg viewBox="-24 -24 48 48" className="size-7" aria-hidden="true">
        <g stroke="currentColor" strokeWidth="4" strokeLinecap="round" fill="none">
          <path d="M-9 -9 9 9M9 -9 -9 9" />
          <circle cx="-13" cy="-13" r="7" />
          <circle cx="13" cy="-13" r="7" />
          <circle cx="-13" cy="13" r="7" />
          <circle cx="13" cy="13" r="7" />
        </g>
        <circle r="4.5" className="fill-lamp" />
      </svg>
      <span className="display text-xl">Aero Guardian</span>
    </span>
  );
}

const fieldClass =
  "rounded-md border border-street bg-ground px-3.5 py-3 text-base text-paper placeholder:text-haze/60";

function Login() {
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const login = useMutation({
    mutationFn: () => api<{ user: SessionUser }>("/auth/login", { email, password }),
    onSuccess: ({ user }) => queryClient.setQueryData(["session"], user),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    login.mutate();
  };
  const error = login.error instanceof ApiError ? login.error : login.error ? "network" : null;

  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_minmax(24rem,30rem)]">
      <section className="relative flex min-h-[46dvh] items-end overflow-hidden">
        <Patrol flying className="absolute inset-0 size-full" />
        <div className="absolute inset-x-0 bottom-0 h-2/3 bg-linear-to-t from-night via-night/70 to-transparent" />
        <div className="relative px-6 pb-8 sm:px-10 lg:px-14 lg:pb-14">
          <h1 className="display max-w-[17ch] text-balance text-[clamp(2.5rem,6.2vw,5.25rem)]">
            Veja a ronda passar pela sua rua.
          </h1>
          <p className="mt-4 max-w-[38ch] text-base text-haze sm:text-lg">
            Acompanhe o drone ao vivo enquanto ele sobrevoa o seu imóvel.
          </p>
        </div>
      </section>

      <main className="flex flex-col justify-center gap-10 px-6 py-10 sm:px-10 lg:border-l lg:border-dusk lg:px-12">
        <Wordmark />
        <form onSubmit={submit} className="flex flex-col gap-5">
          <h2 className="display text-3xl">Entrar</h2>
          <label className="flex flex-col gap-1.5 text-sm text-haze">
            E-mail
            <input
              className={fieldClass}
              type="email"
              autoComplete="username"
              inputMode="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm text-haze">
            Senha
            <input
              className={fieldClass}
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <button
            type="submit"
            disabled={login.isPending}
            className="mt-1 rounded-md bg-lamp px-4 py-3.5 font-bold text-night transition-colors hover:bg-[#ffc670] disabled:opacity-60"
          >
            {login.isPending ? "Entrando…" : "Entrar"}
          </button>
          <p role="alert" className="min-h-6 text-sm text-flare">
            {error &&
              (error === "network"
                ? "Sem conexão com o servidor. Confira a internet e tente de novo."
                : error.status === 401
                  ? "E-mail ou senha incorretos."
                  : error.status === 429
                    ? "Muitas tentativas. Aguarde um minuto e tente de novo."
                    : "O servidor não respondeu como esperado. Tente de novo.")}
          </p>
        </form>
        <p className="text-sm text-haze">
          O acesso é criado pela sua empresa de segurança. Fale com ela se ainda não recebeu o seu.
        </p>
      </main>
    </div>
  );
}

const relative = new Intl.RelativeTimeFormat("pt-BR", { numeric: "auto" });

function lastSeen(iso: string | null): { text: string; online: boolean } {
  if (!iso) return { text: "Nunca conectou", online: false };
  const seconds = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 90) return { text: "Conectado agora", online: true };
  const text =
    seconds < 3600
      ? relative.format(-Math.round(seconds / 60), "minute")
      : seconds < 86_400
        ? relative.format(-Math.round(seconds / 3600), "hour")
        : relative.format(-Math.round(seconds / 86_400), "day");
  return { text: `Visto ${text}`, online: false };
}

function Devices() {
  const devices = useQuery({
    queryKey: ["devices"],
    queryFn: async () => (await api<{ devices: Device[] }>("/devices")).devices,
    refetchInterval: 15_000,
  });

  return (
    <section aria-labelledby="devices-title">
      <h2 id="devices-title" className="display text-2xl">
        Equipamentos
      </h2>
      {devices.isError ? (
        <p className="mt-3 text-flare">
          Não foi possível carregar os equipamentos.{" "}
          <button type="button" className="underline" onClick={() => devices.refetch()}>
            Tentar de novo
          </button>
        </p>
      ) : devices.data?.length === 0 ? (
        <p className="mt-3 max-w-[52ch] text-haze">
          Nenhum equipamento registrado. Abra o endereço do piloto dentro do DJI Pilot 2 e entre com
          a conta de piloto: o controle e a aeronave aparecem aqui.
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-dusk border-y border-dusk">
          {devices.data?.map((device) => {
            const seen = lastSeen(device.lastSeenAt);
            return (
              <li key={device.sn} className="flex items-center justify-between gap-4 py-3.5">
                <div className="min-w-0">
                  <p className="font-bold">
                    {device.kind === "gateway" ? "Controle" : "Aeronave"}
                    {device.model ? ` ${device.model}` : ""}
                  </p>
                  <p className="truncate text-sm text-haze tabular-nums">{device.sn}</p>
                </div>
                <p
                  className={`flex shrink-0 items-center gap-2 text-sm ${seen.online ? "text-lamp" : "text-haze"}`}
                >
                  <span
                    className={`size-2 rounded-full ${seen.online ? "bg-lamp" : "border border-haze"}`}
                  />
                  {seen.text}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Home({ user }: { user: SessionUser }) {
  const queryClient = useQueryClient();
  const logout = useMutation({
    mutationFn: () => api("/auth/logout", {}),
    onSuccess: () => queryClient.clear(),
    onSettled: () => queryClient.setQueryData(["session"], null),
  });
  const operates = user.role === "pilot" || user.role === "company_admin";

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-4xl flex-col px-5 sm:px-8">
      <header className="flex items-center justify-between gap-4 py-5">
        <Wordmark />
        <div className="flex items-center gap-4">
          <div className="hidden text-right sm:block">
            <p className="text-sm font-bold">{user.name}</p>
            <p className="text-sm text-haze">{ROLE_LABEL[user.role]}</p>
          </div>
          <button
            type="button"
            onClick={() => logout.mutate()}
            className="rounded-md border border-street px-3.5 py-2 text-sm hover:bg-dusk"
          >
            Sair
          </button>
        </div>
      </header>

      <main className="flex flex-1 flex-col gap-12 pb-12">
        <section className="relative flex min-h-[22rem] items-end overflow-hidden rounded-xl border border-dusk">
          <Patrol className="absolute inset-0 size-full" />
          <div className="absolute inset-0 bg-linear-to-t from-night/95 via-night/50 to-transparent" />
          <div className="relative p-6 sm:p-9">
            <h1 className="display text-[clamp(2rem,5vw,3.25rem)]">Nenhuma ronda no ar.</h1>
            <p className="mt-3 max-w-[44ch] text-haze">
              {operates
                ? "Quando o piloto iniciar uma ronda, a transmissão ao vivo aparece aqui."
                : "Quando o drone decolar para a sua rua, a transmissão ao vivo aparece aqui."}
            </p>
          </div>
        </section>
        {operates && <Devices />}
      </main>
    </div>
  );
}

export function App() {
  const session = useSession();
  if (session.isPending) return null;
  if (session.isError) {
    return (
      <div className="flex min-h-dvh flex-col items-start justify-center gap-4 px-6 sm:px-10">
        <Wordmark />
        <p className="display text-3xl">Sem conexão com o servidor.</p>
        <button
          type="button"
          className="rounded-md bg-lamp px-4 py-3 font-bold text-night"
          onClick={() => session.refetch()}
        >
          Tentar de novo
        </button>
      </div>
    );
  }
  return session.data ? <Home user={session.data} /> : <Login />;
}
