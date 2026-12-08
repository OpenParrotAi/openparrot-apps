$ErrorActionPreference = 'Stop'
if (-not $env:WINDOWS_CERTIFICATE_BASE64 -or -not $env:WINDOWS_CERTIFICATE_PASSWORD) {
    throw 'WINDOWS_CERTIFICATE_BASE64 and WINDOWS_CERTIFICATE_PASSWORD are required'
}
$certificatePath = Join-Path $env:RUNNER_TEMP 'openparrot-signing.pfx'
try {
    [IO.File]::WriteAllBytes($certificatePath, [Convert]::FromBase64String($env:WINDOWS_CERTIFICATE_BASE64))
    $password = ConvertTo-SecureString $env:WINDOWS_CERTIFICATE_PASSWORD -AsPlainText -Force
    $details = Get-PfxData -FilePath $certificatePath -Password $password
    if ($details.EndEntityCertificates.Count -ne 1) { throw 'Expected one signing certificate' }
    $thumbprint = $details.EndEntityCertificates[0].Thumbprint
    if (Test-Path -LiteralPath "Cert:\CurrentUser\My\$thumbprint") {
        throw 'Use a dedicated release runner account without a preinstalled signing identity'
    }
    $imported = @(Import-PfxCertificate -FilePath $certificatePath -CertStoreLocation Cert:\CurrentUser\My -Password $password)
    "OPENPARROT_IMPORTED_CERTIFICATE=true" | Out-File -FilePath $env:GITHUB_ENV -Append -Encoding utf8
    "WINDOWS_CERTIFICATE_THUMBPRINT=$thumbprint" | Out-File -FilePath $env:GITHUB_ENV -Append -Encoding utf8
    $certificate = @($imported | Where-Object { $_.Thumbprint -eq $thumbprint })
    if ($certificate.Count -ne 1) { throw 'Expected the selected signing certificate after import' }
    $certificate = $certificate[0]
    if (-not $certificate.HasPrivateKey) { throw 'Signing certificate has no private key' }
    if ($certificate.NotAfter -le (Get-Date)) { throw 'Signing certificate has expired' }
} finally {
    Remove-Item -LiteralPath $certificatePath -Force -ErrorAction SilentlyContinue
}
