variable "region" {
  description = "Region of the instance and buckets. São Paulo keeps live-stream latency low."
  type        = string
  default     = "sa-east-1"
}

variable "name" {
  description = "Prefix for resource names."
  type        = string
  default     = "aero-guardian"
}

variable "domain" {
  description = "Apex domain, e.g. aeroguardian.com.br. Subdomains api, pilot, media, hls, mqtt and app are created under it."
  type        = string
}

variable "route53_zone_id" {
  description = "Existing hosted zone for the domain. Leave empty to create one (then point the registrar at the name servers in the outputs)."
  type        = string
  default     = ""
}

variable "manage_dns" {
  description = "Create the records in Route 53. Set to false when the domain's DNS is hosted elsewhere and cannot delegate a subdomain; the records to create by hand are in the dns_records_to_create output."
  type        = bool
  default     = true
}

variable "instance_type" {
  description = "arm64 instance running the whole compose stack."
  type        = string
  default     = "t4g.small"
}

variable "root_volume_gb" {
  description = "Root disk. Holds Postgres data and recording segments waiting for upload."
  type        = number
  default     = 30
}

variable "recording_retention_days" {
  description = "Days before a recording is deleted from S3. 31 guarantees at least 30 full days."
  type        = number
  default     = 31

  validation {
    condition     = var.recording_retention_days >= 31
    error_message = "Clients are promised at least 30 days of recordings."
  }
}

variable "backup_retention_days" {
  description = "Days to keep database dumps."
  type        = number
  default     = 30
}

variable "enable_plain_mqtt" {
  description = "Opens tcp/1883 to the internet. Only if the hardware spike shows DJI Pilot 2 refuses wss://. Unencrypted."
  type        = bool
  default     = false
}

variable "github_repository" {
  description = "owner/repo allowed to deploy through GitHub Actions OIDC. Leave empty to skip the deploy role."
  type        = string
  default     = ""
}

variable "create_github_oidc_provider" {
  description = "Set to false if the account already has the token.actions.githubusercontent.com OIDC provider."
  type        = bool
  default     = true
}

variable "budget_monthly_usd" {
  description = "Monthly cost limit for the whole account, in US dollars. Alerts fire at 80% and 100% of it, and when the forecast passes it."
  type        = number
  default     = 40
}

variable "budget_alert_emails" {
  description = "Addresses that receive the cost alerts. Leave empty to create no budget."
  type        = list(string)
  default     = []
}

variable "cdn_alias" {
  description = "Serve the PWA on app.<domain>. CloudFront refuses the alias while a DNS record for it still points at another distribution (e.g. after a destroy and re-create): apply once with false, repoint the CNAME, then apply with true."
  type        = bool
  default     = true
}
