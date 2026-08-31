param(
    [ValidateSet("grayscale", "binary", "all")]
    [string]$Variant = "all"
)

$ErrorActionPreference = "Stop"
$repositoryRoot = Split-Path -Parent $PSScriptRoot
$variants = @{
    grayscale = @{
        Project = "firmware\touch-panel-test"
        Output = "firmware\microbit-v2-touch-panel-test.hex"
    }
    binary = @{
        Project = "firmware\touch-panel-test-binary"
        Output = "firmware\microbit-v2-touch-panel-test-binary.hex"
    }
}

$selectedVariants = if ($Variant -eq "all") {
    @("grayscale", "binary")
} else {
    @($Variant)
}

foreach ($variantName in $selectedVariants) {
    $configuration = $variants[$variantName]
    $projectPath = Join-Path $repositoryRoot $configuration.Project
    $outputPath = Join-Path $repositoryRoot $configuration.Output
    Write-Host "Building $variantName firmware from $projectPath"
    Push-Location $projectPath
    try {
        npm install
        if ($LASTEXITCODE -ne 0) { throw "npm install failed for $variantName" }
        npx pxt target microbit
        if ($LASTEXITCODE -ne 0) { throw "pxt target failed for $variantName" }
        npx pxt install
        if ($LASTEXITCODE -ne 0) { throw "pxt install failed for $variantName" }
        $env:PXT_COMPILE_SWITCHES = "csv---mbcodal"
        npx pxt build
        if ($LASTEXITCODE -ne 0) { throw "pxt build failed for $variantName" }
        Copy-Item -LiteralPath (Join-Path $projectPath "built\binary.hex") -Destination $outputPath -Force
    } finally {
        Pop-Location
    }
    Write-Host "Wrote $outputPath"
}
