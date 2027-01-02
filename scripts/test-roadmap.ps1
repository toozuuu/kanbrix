param([string]$ApiImage, [string]$PostgresImage = 'kanbrix-postgres:latest')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$pg = 'kb-test-' + [Guid]::NewGuid().ToString('N')
$containers = [Collections.Generic.List[string]]::new()
$build = !$ApiImage
function Invoke-TestDocker {
    & docker @args
    if ($LASTEXITCODE) { throw "Docker $($args[0]) failed" }
}
try {
    if ($build) {
        $ApiImage = $pg + ':api'
        Invoke-TestDocker build -t $ApiImage -f "$root/deploy/Dockerfile.api" $root
    }
    $containers.Add((Invoke-TestDocker run --rm -d --name $pg --network none -e POSTGRES_PASSWORD=localtest -e POSTGRES_DB=roadmap_test $PostgresImage))
    Invoke-TestDocker exec $pg sh -c 'for i in $(seq 1 60); do if pg_isready -q -U postgres -h 127.0.0.1; then exec createdb -U postgres partner_test; fi; sleep 1; done; exit 1'
    $token = [Guid]::NewGuid().ToString()
    $fixture = @($token)
    $port = 8080
    foreach ($db in 'roadmap_test','partner_test') {
        $envArgs = @('-e','APP_ENV=test','-e',"DATABASE_URL=postgres://postgres:localtest@127.0.0.1:5432/$db",'-e',"SERVER_PORT=$port",'-e','KANBRIX_AI_LOCAL_ONLY=true')
        if ($port -eq 8080) { $envArgs += @('-e','KANBRIX_AI_DAILY_REQUESTS=8') }
        $containers.Add((Invoke-TestDocker run --rm -d --network "container:$pg" @envArgs $ApiImage))
        $deadline = (Get-Date).AddSeconds(90)
        do {
            Start-Sleep -Seconds 1
            $ready = docker exec $pg psql -U postgres -d $db -At -c 'SELECT count(*) FROM _sqlx_migrations WHERE success' 2>$null
            if ((Get-Date) -gt $deadline) { throw "Migration timeout for $db" }
        } until ([int]$ready -eq (Get-ChildItem "$root/apps/api/migrations/*.sql").Count)
        ("SET kanbrix.fixture_token = '$token';" + [Environment]::NewLine + (Get-Content "$PSScriptRoot/roadmap-fixture.sql" -Raw)) | docker exec -i $pg psql -U postgres -d $db
        if ($LASTEXITCODE) { throw "Fixture failed for $db" }
        $fixture += Invoke-TestDocker exec $pg psql -U postgres -d $db -At -c "SELECT p.workspace_id::text || ' ' || i.id::text FROM issues i JOIN projects p ON p.id=i.project_id WHERE i.issue_number=1"
        $port++
    }
    ($fixture -join ' ') | docker run --rm -i --network "container:$pg" -v "$PSScriptRoot/roadmap-smoke.mjs:/smoke.mjs:ro" node:24-alpine node /smoke.mjs
    if ($LASTEXITCODE) { throw 'Roadmap smoke test failed' }
    $check = @'
SELECT EXISTS(SELECT 1 FROM comments c JOIN users u ON u.id=c.author_id
              WHERE u.email='publisher@roadmap.invalid' AND c.body='[Automation] Publisher check')
AND (SELECT count(DISTINCT action_type) FROM automation_executions
     WHERE status='failed' AND action_type IN ('notify_user','assign_user'))=2
AND EXISTS(SELECT 1 FROM automation_executions WHERE action_type='post_comment'
           AND sample->>'priority' IS NOT NULL AND sample->>'type' IS NOT NULL
           AND sample->>'resolved'='false' AND NOT (sample ? 'title'))
AND EXISTS(SELECT 1 FROM notifications n JOIN users u ON u.id=n.recipient_id WHERE u.email='publisher@roadmap.invalid' AND n.payload->>'message'='Delivery check')
AND NOT EXISTS(SELECT 1 FROM notifications n JOIN users u ON u.id=n.recipient_id WHERE u.email='outsider@roadmap.invalid')
AND NOT EXISTS(SELECT 1 FROM issues i JOIN users u ON u.id=i.assignee_id WHERE u.email='outsider@roadmap.invalid')
'@
    $deadline = (Get-Date).AddSeconds(30)
    while ((Invoke-TestDocker exec $pg psql -U postgres -d partner_test -At -c $check) -ne 't') {
        if ((Get-Date) -gt $deadline) { throw 'Automation identity or membership regression' }
        Start-Sleep -Seconds 1
    }
    Write-Output 'Automation identity and membership passed'
} finally {
    $containers.Reverse()
    foreach ($id in $containers) { docker stop -t 3 $id | Out-Null }
    if ($build) { docker image rm $ApiImage | Out-Null }
}
