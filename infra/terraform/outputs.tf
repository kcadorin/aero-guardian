output "public_ip" {
  description = "Elastic IP of the instance."
  value       = aws_eip.main.public_ip
}

output "instance_id" {
  description = "For `aws ssm start-session --target <id>`."
  value       = aws_instance.main.id
}

output "name_servers" {
  description = "Set these at the domain registrar when the zone was created here."
  value       = var.manage_dns && var.route53_zone_id == "" ? aws_route53_zone.main[0].name_servers : []
}

output "dns_records_to_create" {
  description = "Records to create by hand at the DNS provider when manage_dns is false."
  value = var.manage_dns ? [] : concat(
    [for h in sort(tolist(local.instance_hosts)) : {
      name = "${h}.${var.domain}", type = "A", value = aws_eip.main.public_ip
    }],
    [for o in aws_acm_certificate.app.domain_validation_options : {
      name  = trimsuffix(o.resource_record_name, "."), type = o.resource_record_type,
      value = trimsuffix(o.resource_record_value, ".")
    }],
    [{ name = local.app_host, type = "CNAME", value = aws_cloudfront_distribution.web.domain_name }],
  )
}

output "ecr_repository_url" {
  value = aws_ecr_repository.api.repository_url
}

output "buckets" {
  value = {
    recordings = aws_s3_bucket.recordings.id
    backups    = aws_s3_bucket.backups.id
    web        = aws_s3_bucket.web.id
    artifacts  = aws_s3_bucket.artifacts.id
  }
}

output "cloudfront_distribution_id" {
  value = aws_cloudfront_distribution.web.id
}

output "deploy_role_arn" {
  description = "Role for GitHub Actions. Empty when github_repository is not set."
  value       = local.deploy_enabled ? aws_iam_role.deploy[0].arn : ""
}

output "alerts_topic_arn" {
  description = "Subscribe an e-mail or phone to receive alarms."
  value       = aws_sns_topic.alerts.arn
}
