# Exercise the actual workflow preparation block without network or Git changes.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
$workflow = Get-Content -LiteralPath (Join-Path $root '.gitea/workflows/runner_windows_build.yaml') -Raw
$match = [regex]::Match($workflow, '(?ms)      - name: Prepare the pinned artifact action with native Git\r?\n.*?        run: \|\r?\n(?<body>.*?)(?=      - name:)')
if (-not $match.Success) { throw 'Preparation block missing' }
$body = [regex]::Replace($match.Groups['body'].Value, '(?m)^          ', '')
$block = [scriptblock]::Create($body)
$temporary = Join-Path ([IO.Path]::GetTempPath()) ('artifact-action-test-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $temporary | Out-Null
$script:calls = 0
$script:scenario = ''
function global:git.exe {
    $script:calls++
    $global:LASTEXITCODE = 0
    if ($script:scenario -eq ('fail-' + $script:calls)) { $global:LASTEXITCODE = 1; return }
    if ($args -contains 'checkout' -and $script:scenario -ne 'missing-descriptor') {
        Set-Content -LiteralPath '.ci-actions/upload-artifact/action.yml' -Value 'name: test'
    }
    if ($args -contains 'rev-parse') {
        if ($script:scenario -eq 'wrong-revision') { return ('0' * 40) }
        return 'ff15f0306b3f739f7b6fd43fb5d26cd321bd4de5'
    }
}
try {
    foreach ($scenario in @('success', 'fail-1', 'fail-2', 'fail-3', 'fail-4', 'wrong-revision', 'missing-descriptor', 'existing-directory')) {
        $script:scenario = $scenario; $script:calls = 0
        $directory = Join-Path $temporary $scenario
        New-Item -ItemType Directory -Path $directory | Out-Null
        Push-Location $directory
        try {
            if ($scenario -eq 'existing-directory') { New-Item -ItemType Directory -Path '.ci-actions' | Out-Null }
            $failed = $false
            try { & $block | Out-Null } catch { $failed = $true }
            if ($failed -ne ($scenario -ne 'success')) { throw ('Unexpected result: ' + $scenario) }
            if ($scenario -eq 'existing-directory' -and $script:calls -ne 0) { throw 'Existing directory must fail before Git' }
            if ($scenario -match '^fail-(\d)$' -and $script:calls -ne [int]$Matches[1]) { throw 'Git failure did not stop subsequent commands' }
        } finally { Pop-Location }
    }
    Write-Output 'Eight artifact preparation behavior checks passed.'
} finally {
    Remove-Item -LiteralPath $temporary -Recurse -Force
    Remove-Item Function:\git.exe
}
