data "aws_availability_zones" "available" {
  state = "available"
}

resource "aws_vpc" "main" {
  cidr_block           = "10.20.0.0/16"
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = { Name = var.name }
}

resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = var.name }
}

resource "aws_subnet" "public" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.20.0.0/24"
  availability_zone = data.aws_availability_zones.available.names[0]
  tags              = { Name = "${var.name}-public" }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = "${var.name}-public" }

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }
}

resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}

locals {
  # Everything the instance serves to the internet. No SSH: access is through SSM.
  ingress = merge(
    {
      http       = { port = 80, protocol = "tcp", description = "HTTP, redirect and ACME challenges" }
      https      = { port = 443, protocol = "tcp", description = "API, pilot page, WHIP/WHEP, HLS, MQTT over WebSocket" }
      http3      = { port = 443, protocol = "udp", description = "HTTP/3" }
      webrtc_udp = { port = 8189, protocol = "udp", description = "WebRTC media" }
      webrtc_tcp = { port = 8189, protocol = "tcp", description = "WebRTC media, TCP fallback" }
      rtmp       = { port = 1935, protocol = "tcp", description = "RTMP ingest fallback from the controller" }
    },
    var.enable_plain_mqtt ? {
      mqtt_plain = { port = 1883, protocol = "tcp", description = "Plain MQTT fallback for DJI Pilot 2" }
    } : {}
  )
}

resource "aws_security_group" "instance" {
  name_prefix = "${var.name}-"
  description = "Aero Guardian instance"
  vpc_id      = aws_vpc.main.id
  tags        = { Name = var.name }

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_vpc_security_group_ingress_rule" "instance" {
  for_each = local.ingress

  security_group_id = aws_security_group.instance.id
  description       = each.value.description
  ip_protocol       = each.value.protocol
  from_port         = each.value.port
  to_port           = each.value.port
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_vpc_security_group_egress_rule" "all" {
  security_group_id = aws_security_group.instance.id
  description       = "All outbound"
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}
