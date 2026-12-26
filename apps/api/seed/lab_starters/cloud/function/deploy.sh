#!/bin/bash
# Create the function in the AWS emulator and call it. The first call downloads the Python runtime.
set -e
cd "$(dirname "$0")"
zip -q function.zip app.py
aws iam create-role --role-name lab --assume-role-policy-document '{"Version":"2012-10-17","Statement":[]}' > /dev/null || true
aws lambda create-function --function-name add --runtime python3.12 --handler app.handler \
  --role arn:aws:iam::123456789012:role/lab --zip-file fileb://function.zip > /dev/null
aws lambda invoke --function-name add --cli-binary-format raw-in-base64-out --payload '{"a": 2, "b": 40}' result.json > /dev/null
cat result.json
