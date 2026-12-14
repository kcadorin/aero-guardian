data "aws_caller_identity" "current" {}

locals {
  bucket_prefix = "${var.name}-${data.aws_caller_identity.current.account_id}"
  private_buckets = {
    recordings = aws_s3_bucket.recordings.id
    backups    = aws_s3_bucket.backups.id
    web        = aws_s3_bucket.web.id
    artifacts  = aws_s3_bucket.artifacts.id
  }
}

# Ronda recordings. Served to clients only through short-lived presigned URLs.
resource "aws_s3_bucket" "recordings" {
  bucket = "${local.bucket_prefix}-recordings"
}

resource "aws_s3_bucket_lifecycle_configuration" "recordings" {
  bucket = aws_s3_bucket.recordings.id

  rule {
    id     = "expire-recordings"
    status = "Enabled"
    filter {}

    expiration {
      days = var.recording_retention_days
    }
    abort_incomplete_multipart_upload {
      days_after_initiation = 2
    }
  }
}

# Daily database dumps.
resource "aws_s3_bucket" "backups" {
  bucket = "${local.bucket_prefix}-backups"
}

resource "aws_s3_bucket_versioning" "backups" {
  bucket = aws_s3_bucket.backups.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "backups" {
  bucket = aws_s3_bucket.backups.id

  rule {
    id     = "expire-backups"
    status = "Enabled"
    filter {}

    expiration {
      days = var.backup_retention_days
    }
    noncurrent_version_expiration {
      noncurrent_days = 7
    }
  }
}

# Static client PWA, served by CloudFront.
resource "aws_s3_bucket" "web" {
  bucket = "${local.bucket_prefix}-web"
}

# Build outputs handed to the instance on deploy (pilot page, compose files).
resource "aws_s3_bucket" "artifacts" {
  bucket = "${local.bucket_prefix}-artifacts"
}

resource "aws_s3_bucket_public_access_block" "private" {
  for_each = local.private_buckets

  bucket                  = each.value
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "private" {
  for_each = local.private_buckets

  bucket = each.value
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_ecr_repository" "api" {
  name                 = "${var.name}/api"
  image_tag_mutability = "IMMUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }
}

resource "aws_ecr_lifecycle_policy" "api" {
  repository = aws_ecr_repository.api.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep the last 15 images"
      selection    = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 15 }
      action       = { type = "expire" }
    }]
  })
}
