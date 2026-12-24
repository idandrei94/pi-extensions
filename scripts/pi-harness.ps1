# Launch Pi with the private CA exported for Node and curl.
# Usage: .\scripts\pi-harness.ps1 [pi args...]
$ca = Join-Path $env:USERPROFILE "bin\mkcert-rootCA.pem"
if (Test-Path $ca) {
  $env:NODE_EXTRA_CA_CERTS = $ca
  $env:CURL_CA_BUNDLE = $ca
}
if (Get-Command pi -ErrorAction SilentlyContinue) {
  & pi @args
} else {
  Write-Error "pi is not on PATH. Install @earendil-works/pi-coding-agent or run its CLI with node."
}
