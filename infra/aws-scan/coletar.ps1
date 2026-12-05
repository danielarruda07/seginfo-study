<#
  Coletor SOMENTE LEITURA da postura de segurança da AWS (alimenta packages/shared/src/awsPostura.ts).

  Uso:   .\coletar.ps1 -Perfil daniel.arruda.leitura -Regioes us-east-2,us-east-1
  Saída: coleta-aws.json (guarde em pasta *.local: tem IDs de conta e de recursos, nunca suba ao repositório).

  Garantias:
    - Só comandos Describe/List/Get. Nenhum Create, Put, Update, Delete.
    - Variáveis de ambiente: só os NOMES, nunca os valores.
    - Um comando que falha (sem permissão) vira null e o resto continua.
  Permissões que cobrem tudo: políticas gerenciadas SecurityAudit e ViewOnlyAccess.
#>
param(
  [string]$Perfil = 'default',
  [string[]]$Regioes = @('us-east-2', 'us-east-1'),
  [string]$Saida = 'coleta-aws.json'
)
$ErrorActionPreference = 'Continue'

function Invoke-AwsLeitura {
  param([string[]]$Argumentos, [string]$Regiao)
  $cmd = @($Argumentos) + @('--profile', $Perfil, '--output', 'json')
  if ($Regiao) { $cmd += @('--region', $Regiao) }
  $txt = & aws @cmd 2>$null
  if ($LASTEXITCODE -ne 0 -or -not $txt) { return $null }
  try { return ($txt -join "`n" | ConvertFrom-Json) } catch { return $null }
}

$coleta = [ordered]@{ geradoEm = (Get-Date).ToUniversalTime().ToString('o'); regioes = $Regioes }
$ident = Invoke-AwsLeitura @('sts', 'get-caller-identity') $Regioes[0]
if (-not $ident) { Write-Error 'Sem acesso: confira o perfil e o login (aws sso login).'; exit 1 }
Write-Host "Conta $($ident.Account) como $($ident.Arn)"

# IAM: relatório de credenciais (CSV)
$null = Invoke-AwsLeitura @('iam', 'generate-credential-report') $Regioes[0]
Start-Sleep -Seconds 3
$b64 = & aws iam get-credential-report --query Content --output text --profile $Perfil 2>$null
if ($LASTEXITCODE -eq 0 -and $b64) { $coleta.iamRelatorioCsv = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64)) }

# CloudFront e WAF
$coleta.cloudfront = Invoke-AwsLeitura @('cloudfront', 'list-distributions') 'us-east-1'
$waf = @()
foreach ($alvo in @(@{ e = 'CLOUDFRONT'; r = 'us-east-1' }) + ($Regioes | ForEach-Object { @{ e = 'REGIONAL'; r = $_ } })) {
  $lista = Invoke-AwsLeitura @('wafv2', 'list-web-acls', '--scope', $alvo.e) $alvo.r
  foreach ($a in @($lista.WebACLs)) {
    if (-not $a) { continue }
    $acl = Invoke-AwsLeitura @('wafv2', 'get-web-acl', '--name', $a.Name, '--id', $a.Id, '--scope', $alvo.e) $alvo.r
    $log = Invoke-AwsLeitura @('wafv2', 'get-logging-configuration', '--resource-arn', $a.ARN) $alvo.r
    $waf += [ordered]@{ escopo = $alvo.e; regiao = $alvo.r; acl = $acl; logging = $log }
  }
}
$coleta.wafAcls = $waf

# CloudTrail
$trilhas = Invoke-AwsLeitura @('cloudtrail', 'describe-trails') $Regioes[0]
$status = [ordered]@{}
foreach ($t in @($trilhas.trailList)) { if ($t) { $status[$t.Name] = Invoke-AwsLeitura @('cloudtrail', 'get-trail-status', '--name', $t.TrailARN) $t.HomeRegion } }
$coleta.cloudtrail = [ordered]@{ trilhas = $trilhas; status = $status }

# Detecção, rede, bancos, logs e Cognito por região
$det = @(); $sg = @(); $rds = @(); $logs = @(); $cog = @()
foreach ($r in $Regioes) {
  $gd = Invoke-AwsLeitura @('guardduty', 'list-detectors') $r
  $sh = Invoke-AwsLeitura @('securityhub', 'describe-hub') $r
  $cf = Invoke-AwsLeitura @('configservice', 'describe-configuration-recorder-status') $r
  $det += [ordered]@{
    regiao = $r
    guardduty = $(if ($gd) { @($gd.DetectorIds) } else { $null })
    securityhub = $(if ($sh) { $true } else { $false })
    config = $(if ($cf) { [bool](@($cf.ConfigurationRecordersStatus) | Where-Object { $_.recording }) } else { $null })
  }
  $sg += [ordered]@{ regiao = $r; dados = (Invoke-AwsLeitura @('ec2', 'describe-security-groups') $r) }
  $rds += [ordered]@{ regiao = $r; dados = (Invoke-AwsLeitura @('rds', 'describe-db-instances') $r) }
  $logs += [ordered]@{ regiao = $r; dados = (Invoke-AwsLeitura @('logs', 'describe-log-groups') $r) }
  $pools = Invoke-AwsLeitura @('cognito-idp', 'list-user-pools', '--max-results', '60') $r
  foreach ($p in @($pools.UserPools)) { if ($p) { $cog += (Invoke-AwsLeitura @('cognito-idp', 'describe-user-pool', '--user-pool-id', $p.Id) $r) } }
}
$coleta.deteccao = $det; $coleta.gruposSeguranca = $sg; $coleta.rds = $rds; $coleta.logGroups = $logs; $coleta.cognito = $cog

# S3 (global): bloqueio de acesso público por bucket
$s3 = @()
$buckets = Invoke-AwsLeitura @('s3api', 'list-buckets') $Regioes[0]
foreach ($b in @($buckets.Buckets)) {
  if (-not $b) { continue }
  $s3 += [ordered]@{ nome = $b.Name; bloqueio = (Invoke-AwsLeitura @('s3api', 'get-public-access-block', '--bucket', $b.Name) $Regioes[0]) }
}
$coleta.s3 = $s3

# Variáveis de ambiente: SÓ OS NOMES
$vars = @()
foreach ($r in $Regioes) {
  $fns = Invoke-AwsLeitura @('lambda', 'list-functions', '--query', 'Functions[].{n:FunctionName,k:keys(Environment.Variables||`{}`)}') $r
  foreach ($f in @($fns)) { if ($f -and $f.k) { $vars += [ordered]@{ recurso = "lambda:$($f.n)"; chaves = @($f.k) } } }
  $svcs = Invoke-AwsLeitura @('apprunner', 'list-services') $r
  foreach ($s in @($svcs.ServiceSummaryList)) {
    if (-not $s) { continue }
    $d = Invoke-AwsLeitura @('apprunner', 'describe-service', '--service-arn', $s.ServiceArn) $r
    $cfg = $d.Service.SourceConfiguration.ImageRepository.ImageConfiguration
    $nomes = @()
    if ($cfg.RuntimeEnvironmentVariables) { $nomes += $cfg.RuntimeEnvironmentVariables.PSObject.Properties.Name }
    if ($nomes.Count) { $vars += [ordered]@{ recurso = "apprunner:$($s.ServiceName)"; chaves = $nomes } }
  }
}
$coleta.variaveis = $vars

$coleta | ConvertTo-Json -Depth 25 | Set-Content -Path $Saida -Encoding UTF8
Write-Host "Pronto: $Saida. Guarde em pasta *.local e não suba ao repositório."
