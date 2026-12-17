#!/bin/sh
# LocalStack ready hook: creates the bucket `wirestock` unless it exists.
awslocal s3api head-bucket --bucket wirestock 2>/dev/null || awslocal s3 mb s3://wirestock
