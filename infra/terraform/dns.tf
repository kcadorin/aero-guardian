resource "aws_route53_zone" "main" {
  count = var.manage_dns && var.route53_zone_id == "" ? 1 : 0
  name  = var.domain
}

locals {
  zone_id = !var.manage_dns ? "" : (
    var.route53_zone_id != "" ? var.route53_zone_id : aws_route53_zone.main[0].zone_id
  )
  # Served by the instance through Caddy.
  instance_hosts = toset(["api", "pilot", "media", "hls", "mqtt"])
  app_host       = "app.${var.domain}"
}

resource "aws_route53_record" "instance" {
  for_each = var.manage_dns ? local.instance_hosts : toset([])

  zone_id = local.zone_id
  name    = "${each.key}.${var.domain}"
  type    = "A"
  ttl     = 300
  records = [aws_eip.main.public_ip]
}

resource "aws_route53_record" "app" {
  count = var.manage_dns ? 1 : 0

  zone_id = local.zone_id
  name    = local.app_host
  type    = "A"

  alias {
    name                   = aws_cloudfront_distribution.web.domain_name
    zone_id                = aws_cloudfront_distribution.web.hosted_zone_id
    evaluate_target_health = false
  }
}
