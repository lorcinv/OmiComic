param(
    # -File passes strings, while interactive callers can pass a script block.
    [Parameter(Mandatory, Position=0)]
    [object]$Command,
    [Parameter(Position=1, ValueFromRemainingArguments)]
    [string[]]$CommandArguments
)

$ErrorActionPreference = 'Stop'
$project = (Get-Item -LiteralPath (Join-Path $PSScriptRoot '..')).FullName
$systemDrive = [IO.Path]::GetPathRoot($env:SystemRoot)
if ([IO.Path]::GetPathRoot($project) -eq $systemDrive) {
    throw 'Run OmiComic build and test work from a checkout outside the Windows system drive.'
}

$workspace = Join-Path $project '.cache\local-workspace'
$temp = Join-Path $workspace 'tmp'
$androidHome = Join-Path $project '.cache\android-tools\avd'
$envPaths = @{
    TEMP = $temp
    TMP = $temp
    TMPDIR = $temp
    ANDROID_USER_HOME = $androidHome
    ANDROID_EMULATOR_HOME = $androidHome
    ANDROID_AVD_HOME = $androidHome
    ELECTRON_CACHE = Join-Path $workspace 'electron'
    ELECTRON_BUILDER_CACHE = Join-Path $workspace 'electron-builder'
    PLAYWRIGHT_BROWSERS_PATH = Join-Path $workspace 'playwright'
    GRADLE_USER_HOME = Join-Path $workspace 'gradle'
    npm_config_cache = Join-Path $project '.npm-cache'
}
$mavenRepository = Join-Path $workspace 'maven\repository'

foreach ($path in @($envPaths.Values | Select-Object -Unique) + @($mavenRepository)) {
    for ($parent = $path; $parent; $parent = Split-Path -Parent $parent) {
        $item = Get-Item -LiteralPath $parent -Force -ErrorAction SilentlyContinue
        if ($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "OmiComic workspace path is redirected: $parent"
        }
    }
    [void][IO.Directory]::CreateDirectory($path)
}

$localEnvironment = $envPaths.Clone()
$javaOptions = '-Djava.io.tmpdir="{0}" -Dmaven.repo.local="{1}"' -f $temp, $mavenRepository
$localEnvironment.JAVA_TOOL_OPTIONS = "$env:JAVA_TOOL_OPTIONS $javaOptions".Trim()

$previous = @{}
Push-Location -LiteralPath $project
try {
    foreach ($entry in $localEnvironment.GetEnumerator()) {
        $previous[$entry.Key] = [Environment]::GetEnvironmentVariable($entry.Key, 'Process')
        [Environment]::SetEnvironmentVariable($entry.Key, $entry.Value, 'Process')
    }
    $global:LASTEXITCODE = 0
    & $Command @CommandArguments
    if ($global:LASTEXITCODE -ne 0) {
        throw "OmiComic command returned exit code $global:LASTEXITCODE."
    }
} finally {
    foreach ($entry in $previous.GetEnumerator()) {
        if ($null -eq $entry.Value) {
            Remove-Item -LiteralPath "Env:$($entry.Key)" -ErrorAction SilentlyContinue
        } else {
            [Environment]::SetEnvironmentVariable($entry.Key, $entry.Value, 'Process')
        }
    }
    Pop-Location
}
