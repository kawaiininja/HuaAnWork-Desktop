import { describe, expect, it } from 'vitest'
import { maskSecrets } from '../src/mask-secrets.ts'

describe('maskSecrets', () => {
  it('masks API key values', () => {
    const masked = maskSecrets('key is sk-1234abcd5678')
    expect(masked).toContain('sk-****')
    expect(masked).not.toContain('sk-1234abcd')
  })

  it('masks bearer tokens in headers', () => {
    const masked = maskSecrets('Authorization: Bearer abc.def.ghi')
    expect(masked).toContain('Bearer ****')
    expect(masked).not.toContain('abc.def.ghi')
  })

  it('masks basic authorization credentials', () => {
    const masked = maskSecrets('Authorization: Basic dXNlcjpwYXNzd29yZA==')
    expect(masked).toBe('Authorization: Basic ****')
    expect(masked).not.toContain('dXNlcjpwYXNzd29yZA==')
  })

  it('masks cookie header values', () => {
    const masked = maskSecrets('Cookie: session=short-secret; theme=dark')
    expect(masked).toBe('Cookie: ****')
    expect(masked).not.toContain('short-secret')
  })

  it('masks URL userinfo and sensitive query values', () => {
    const masked = maskSecrets('GET https://user:pass@example.com/api?token=short&mode=fast')
    expect(masked).toBe('GET https://****:****@example.com/api?token=****&mode=fast')
    expect(masked).not.toContain('user:pass')
    expect(masked).not.toContain('token=short')
  })

  it('masks named secret fields even when their values are short', () => {
    const masked = maskSecrets('api_key=short password: hunter2 mode=fast')
    expect(masked).toBe('api_key=**** password: **** mode=fast')
    expect(masked).not.toContain('hunter2')
  })

  it('masks quoted secret fields in rendered JSON', () => {
    const masked = maskSecrets(JSON.stringify({
      api_key: 'short-secret',
      code: 'short-code',
      nested: {
        access_token: 'access123',
        authorization: 'custom-auth',
        password: 'hunter2',
        token: 'abc123',
        'x-api-key': 'short-key',
      },
      mode: 'fast',
    }))

    expect(masked).toBe('{"api_key":"****","code":"****","nested":{"access_token":"****","authorization":"****","password":"****","token":"****","x-api-key":"****"},"mode":"fast"}')
    expect(masked).not.toContain('short-secret')
    expect(masked).not.toContain('short-code')
    expect(masked).not.toContain('access123')
    expect(masked).not.toContain('custom-auth')
    expect(masked).not.toContain('short-key')
    expect(masked).not.toContain('hunter2')
    expect(masked).not.toContain('abc123')
  })

  it('masks JWT tokens in full, including short segments', () => {
    const jwt = 'eyJaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.eyJaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.aaaaaaaaaaaa'
    expect(maskSecrets(jwt)).toBe('eyJ****')
    const masked = maskSecrets(`raw ${jwt} end`)
    expect(masked).toBe('raw eyJ**** end')
    expect(masked).not.toContain('eyJzdWIiOiIxMjM0NTY3ODkwIn0')
    expect(masked).not.toContain('abc123XYZ_-')
    expect(masked).not.toContain('hbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9')
  })

  it('masks AWS access key IDs keeping only the 3-char prefix', () => {
    expect(maskSecrets('AKIAIOSFODNN7EXAMPLE')).toBe('AKI****')
    expect(maskSecrets('ASIAIOSFODNN7EXAMPLE')).toBe('ASI****')
    const masked = maskSecrets('aws AKIAIOSFODNN7EXAMPLE and ASIAIOSFODNN7EXAMPLE')
    expect(masked).not.toContain('IOSFODNN7EXAMPLE')
  })

  it('masks credentials and sensitive query params in non-HTTP DSNs', () => {
    const postgres = maskSecrets('postgres://admin:s3cr3t@db.internal:5432/app')
    expect(postgres).toBe('postgres://****:****@db.internal:5432/app')
    expect(postgres).not.toContain('s3cr3t')

    const redis = maskSecrets('redis://:pass123@10.0.0.5:6379/0')
    expect(redis).toBe('redis://:****@10.0.0.5:6379/0')
    expect(redis).not.toContain('pass123')

    const mongo = maskSecrets('mongodb+srv://u:p@cluster.example/db')
    expect(mongo).toBe('mongodb+srv://****:****@cluster.example/db')

    const withQuery = maskSecrets('mysql://root:pw123@db.internal:3306/app?password=q2w3e4&sslmode=require')
    expect(withQuery).toBe('mysql://****:****@db.internal:3306/app?password=****&sslmode=require')
    expect(withQuery).not.toContain('q2w3e4')
  })

  it('masks multi-line PEM private key blocks as a whole', () => {
    const pem = [
      '-----BEGIN RSA PRIVATE KEY-----',
      'MIItestPrivateKeyBodyLineOne',
      'MIItestPrivateKeyBodyLineTwo',
      '-----END RSA PRIVATE KEY-----',
    ].join('\n')
    const masked = maskSecrets(`before\n${pem}\nafter`)
    expect(masked).toBe('before\n[REDACTED_PRIVATE_KEY]\nafter')
    expect(masked).not.toContain('MIItestPrivateKeyBodyLine')
    expect(masked).not.toContain('PRIVATE KEY-----')
  })

  it('masks Chinese password, passphrase, and secret key expressions', () => {
    const dbPassword = maskSecrets('数据库密码：MyP@ssw0rd!')
    expect(dbPassword).toBe('数据库密码：****')
    expect(dbPassword).not.toContain('MyP@ssw0rd!')

    const prodSecret = maskSecrets('生产密钥=abc987654')
    expect(prodSecret).toBe('生产密钥=****')
    expect(prodSecret).not.toContain('abc987654')

    const loginPassphrase = maskSecrets('登录口令: secret_42')
    expect(loginPassphrase).toBe('登录口令: ****')
    expect(loginPassphrase).not.toContain('secret_42')
  })

  it('leaves ordinary prose untouched', () => {
    expect(maskSecrets('hello world, profile "desktop"')).toBe('hello world, profile "desktop"')
  })

  // D1(C6):控制器用真实模块实证的全明文绕过串。每条断言遮蔽后不含原密钥子串。
  it('masks modern sk- keys containing hyphens and underscores', () => {
    const proj = maskSecrets('sk-proj-A1b2C3d4E5f6G7h8I9j0_T3st')
    expect(proj).toBe('sk-****')
    expect(proj).not.toContain('A1b2C3d4E5f6G7h8I9j0')
    const ant = maskSecrets('sk-ant-api03-A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v2W3x4Y5z6_9QxWvA')
    expect(ant).toBe('sk-****')
    expect(ant).not.toContain('9QxWvA')
    expect(ant).not.toContain('A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6')
  })

  it('masks long base64url tokens with underscores, and known-prefix hyphenated keys', () => {
    // 含 _ 的长 token:旧 \b 兜底在 _ 处无尾边界而失效,故用 lookaround 定界并纳入 _。
    const underscore = maskSecrets('token A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6_T3st end')
    expect(underscore).not.toContain('A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6_T3st')
    // 带连字符的真实密钥都有可识别前缀,由 sk- 规则覆盖;兜底**不**纳入 -,否则会整段吞掉
    // 带 UUID 的会话 id 等可 grep 日志标识符(见下方 preserves hyphenated log identifiers 与 logging-integration)。
    const prefixed = maskSecrets('key=sk-ant-api03-A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6_9QxWvA')
    expect(prefixed).not.toContain('A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6_9QxWvA')
  })

  it('masks DSN credentials even when followed by Chinese punctuation or wrapped in backticks', () => {
    // 中文逗号/反引号曾被吞进端口使 new URL 抛错,旧 catch 返回全明文。
    const cn = maskSecrets('postgres://admin:s3cr3t@10.0.0.5:5432，然后')
    expect(cn).toBe('postgres://****:****@10.0.0.5:5432，然后')
    expect(cn).not.toContain('s3cr3t')
    const tick = maskSecrets('`redis://:pass@10.0.0.5:6379`')
    expect(tick).toBe('`redis://:****@10.0.0.5:6379`')
    expect(tick).not.toContain(':pass@')
  })

  it('masks Chinese quoted JSON secret keys and Cookie/Set-Cookie JSON values', () => {
    const cn = maskSecrets('{"密码": "s3cr3t"}')
    expect(cn).toBe('{"密码": "****"}')
    expect(cn).not.toContain('s3cr3t')
    const cookie = maskSecrets('{"Cookie": "abc123"}')
    expect(cookie).toBe('{"Cookie": "****"}')
    expect(cookie).not.toContain('abc123')
    const setCookie = maskSecrets('{"Set-Cookie": "sid=zzzTOPSECRETzzz"}')
    expect(setCookie).toBe('{"Set-Cookie": "****"}')
    expect(setCookie).not.toContain('zzzTOPSECRETzzz')
  })

  it('masks the entire quoted value of an unquoted secret key', () => {
    // 旧 NAMED_SECRET 只匹配到首个空格前,留下 " secret pass" 残余明文。
    const masked = maskSecrets('password="my secret pass"')
    expect(masked).toBe('password=****')
    expect(masked).not.toContain('my secret pass')
    expect(masked).not.toContain('secret pass')
    const trailing = maskSecrets('password="my secret pass" mode=fast')
    expect(trailing).toBe('password=**** mode=fast')
    expect(trailing).not.toContain('secret pass')
  })

  // 校准驳回的两处误报:修复不得把它们当成新泄漏,也不得破坏其既有正确行为。
  it('keeps masking userinfo when the password itself contains @ (WHATWG splits on last @)', () => {
    const masked = maskSecrets('postgres://admin:p@ssw0rd@10.0.0.5:5432/db')
    expect(masked).toBe('postgres://****:****@10.0.0.5:5432/db')
    expect(masked).not.toContain('p@ssw0rd')
  })

  it('masks the whole Cookie JSON value without eating the closing quote', () => {
    const masked = maskSecrets('{"Cookie": "session=secret"}')
    expect(masked).toBe('{"Cookie": "****"}')
    expect(masked).not.toContain('=secret')
  })

  // 防过度脱敏:普通中文句子、普通 URL、普通标识符不得被误打码。
  it('does not over-mask ordinary Chinese prose, URLs, or identifiers', () => {
    for (const ordinary of [
      '今天天气很好，我们去公园散步。',
      '请把周报整理成 Markdown 表格，必须包含步骤清单。',
      'https://example.com/page?mode=fast',
      'https://docs.example.com/guide',
      '参考规范：https://docs.example.com/a',
      'user_id myVariable profile_name const x = 1',
      'hello world, profile "desktop"',
    ]) {
      expect(maskSecrets(ordinary), `should not mask: ${ordinary}`).toBe(ordinary)
    }
  })

  // 回归:长 token 兜底若把 - 纳入字符类,会整段吞掉带 UUID 的会话 id 并经 slice(0,3) 变成 ws-****,
  // 破坏 logging-integration 断言的「可 grep 故障定位标识符」。连字符分隔的标识符必须原样保留。
  it('preserves hyphenated log identifiers (session ids, cluster ids, derived app ids) verbatim', () => {
    for (const identifier of [
      'agent turn failed (session ws-1-session-9f2c1a7e-3b44-4c10-9e55-7a1d2f6b8c30, turn 3, step 2) [REQUEST_EXTENSION]',
      '会话 huaanwork-skill-discovery-slot 与 os-episode:2026-12-29:1',
      'cluster-os-activity:8eace9c57e5c891f 与 app-65d1c37c27e5',
    ]) {
      expect(maskSecrets(identifier), `should not mask: ${identifier}`).toBe(identifier)
    }
  })

  // R4: 三处残余绕过（含截断 PEM，实证推翻 §7.2 C6 原校准论断）。
  it('masks full authority userinfo containing @ in URL fallback without eating query/fragment @', () => {
    const badPort = maskSecrets('postgres://admin:p@ssw0rd@10.0.0.5:badport/db')
    expect(badPort).toBe('postgres://****@10.0.0.5:badport/db')
    expect(badPort).not.toContain('ssw0rd')

    const queryAt = maskSecrets('https://example.com:badport?email=foo@bar.com&token=abc')
    expect(queryAt).toBe('https://example.com:badport?email=foo@bar.com&token=****')
    expect(queryAt).toContain('email=foo@bar.com')
    expect(queryAt).not.toContain('token=abc')
  })

  it('masks Chinese unquoted secret keys with quoted values without over-masking prose', () => {
    expect(maskSecrets('密码="my secret pass" mode=1')).toBe('密码=**** mode=1')
    expect(maskSecrets('口令："top secret 123" 结束')).toBe('口令：**** 结束')
    // 无分隔符的普通中文语句（含「密码」与后续引号）不得被误吞；注：「密码：值」本就归既有 CN_NAMED_SECRET 处理。
    expect(maskSecrets('遇到密码错误，请说"你好"')).toBe('遇到密码错误，请说"你好"')
  })

  it('masks truncated PEM private key blocks even when Base64 lines are split by / or +', () => {
    const truncated = '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA0Z3VS5JJcds3xfn/ygWyF8PbnGy0AHB7M\nabc1234567890\n\n请帮我排查'
    const masked = maskSecrets(truncated)
    expect(masked).toBe('[REDACTED_PRIVATE_KEY]\n\n请帮我排查')
    expect(masked).not.toContain('MIIEowIBAAKCAQEA')
    expect(masked).not.toContain('abc1234567890')

    const encrypted = '-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,1234\n\nMIIEow/ygW+1234'
    expect(maskSecrets(encrypted)).toBe('[REDACTED_PRIVATE_KEY]')

    // 负向：仅提及 PEM 头名的普通散文不得被误替换。
    const prose = '文件头通常是 -----BEGIN PRIVATE KEY----- 格式'
    expect(maskSecrets(prose)).toBe(prose)

    // 线性时间防 ReDoS 冒烟。
    const hostile = `${'-----BEGIN PRIVATE KEY-----\n'.repeat(500)}${' '.repeat(5000)}!`
    const t0 = performance.now()
    maskSecrets(hostile)
    expect(performance.now() - t0).toBeLessThan(200)
  })

  // I-N1: AWS Secret Access Key 字段名与 Access Key ID 邻近配对脱敏；
  // 拒绝无上下文裸 40 位 regex 以免误伤 40 字符相对路径/分支名。
  it('masks AWS secret access key and session token named fields', () => {
    const secret = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'
    const cases: Array<[string, string]> = [
      [`aws_secret_access_key=${secret}`, 'aws_secret_access_key=****'],
      [`AWS_SECRET_ACCESS_KEY=${secret}`, 'AWS_SECRET_ACCESS_KEY=****'],
      [`aws_secret_access_key = ${secret}`, 'aws_secret_access_key = ****'],
      [`secret_access_key=${secret}`, 'secret_access_key=****'],
      [`aws-secret-access-key: ${secret}`, 'aws-secret-access-key: ****'],
      [`awsSecretAccessKey: ${secret}`, 'awsSecretAccessKey: ****'],
      [`aws_secret_key=${secret}`, 'aws_secret_key=****'],
      [JSON.stringify({ aws_secret_access_key: secret }), '{"aws_secret_access_key":"****"}'],
      [JSON.stringify({ secret_access_key: secret }), '{"secret_access_key":"****"}'],
      [`aws_secret_access_key="${secret}"`, 'aws_secret_access_key=****'],
      ['AWS_SESSION_TOKEN=IQoJaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa==', 'AWS_SESSION_TOKEN=****'],
      ['awsSessionToken=IQoJaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa==', 'awsSessionToken=****'],
      [JSON.stringify({ awsSessionToken: 'IQoJaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa==' }), '{"awsSessionToken":"****"}'],
      ['AWSSessionToken: IQoJaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa==', 'AWSSessionToken: ****'],
    ]
    for (const [input, expected] of cases) {
      const masked = maskSecrets(input)
      expect(masked, input).toBe(expected)
      expect(masked, input).not.toContain('bPxRfiCYEXAMPLEKEY')
      expect(masked, input).not.toContain('IQoJaaaaaaaa')
    }
  })

  it('masks 40-char AWS secret values paired near an AWS access key ID', () => {
    const secret = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'
    const plusSecret = 'wJalrXUtnFEMI+K7MDENG/bPxRfiCYEXAMPLEKEY'
    expect(maskSecrets(`AKIAIOSFODNN7EXAMPLE,${secret}`)).toBe('AKI****,wJa****')
    expect(maskSecrets(`AKIAIOSFODNN7EXAMPLE\n${plusSecret}`)).toBe('AKI****\nwJa****')
    expect(maskSecrets(`["ASIAIOSFODNN7EXAMPLE", "${secret}"]`)).toBe('["ASI****", "wJa****"]')
    expect(maskSecrets(`${secret} (AKIAIOSFODNN7EXAMPLE)`)).toBe('wJa**** (AKI****)')
  })

  it('does not mask context-free 40-char paths, git refs, or distant tokens near an access key', () => {
    const paths = [
      'client/HuaAnWorkDesktopV2/SettingsView01',
      'refs/heads/feature/AutoSkillDiscoveryV21',
      'src/v2/components/UserDashboard2026/View',
      'System/Library/Frameworks/CoreFoundation',
    ]
    for (const p of paths) {
      expect(p).toHaveLength(40)
      expect(maskSecrets(p), p).toBe(p)
    }

    const far = `AKIAIOSFODNN7EXAMPLE ${'x'.repeat(220)} client/HuaAnWorkDesktopV2/SettingsView01`
    const maskedFar = maskSecrets(far)
    expect(maskedFar).toContain('AKI****')
    expect(maskedFar).toContain('client/HuaAnWorkDesktopV2/SettingsView01')

    const t0 = performance.now()
    maskSecrets(`AKIAIOSFODNN7EXAMPLE ${'a'.repeat(50_000)}`)
    expect(performance.now() - t0).toBeLessThan(100)
  })

  // R11-I1: 繁体中文密钥标签（密碼/密鑰/私鑰）及非对称弯/角引号含空格值（含英文键 + 弯引号）。
  it('masks Traditional Chinese secret keys and smart/corner quoted values', () => {
    const cases: Array<[string, string]> = [
      ['密碼：hunter2supersecret', '密碼：****'],
      ['密鑰=abc987654321', '密鑰=****'],
      ['私鑰：secret123', '私鑰：****'],
      ['{"密碼": "s3cr3t"}', '{"密碼": "****"}'],
      ['{"密鑰": "s3cr3t"}', '{"密鑰": "****"}'],
      ['{"私鑰": "s3cr3t"}', '{"私鑰": "****"}'],
      ['密码：“admin 12345”', '密码：****'],
      ['密码：「top secret pass」', '密码：****'],
      ['密码：‘my pass word’', '密码：****'],
      ['口令=『my secret phrase』', '口令=****'],
      ['密碼：「admin 12345」 后续', '密碼：**** 后续'],
      ['密码：「single」后续', '密码：****后续'],
      ['password=“my secret pass” mode=1', 'password=**** mode=1'],
    ]
    for (const [input, expected] of cases) {
      expect(maskSecrets(input), input).toBe(expected)
    }
    for (const ordinary of [
      '遇到密码错误，请说“你好”',
      '遇到密碼錯誤，請說「你好」',
    ]) {
      expect(maskSecrets(ordinary), ordinary).toBe(ordinary)
    }
  })

  // R11-M4: 含 _ 的 ≥32 长串要求同时具备大小写字母与数字，避免误打码 snake_case / SCREAMING_SNAKE_CASE 标识符。
  it('preserves long underscore identifiers while still masking high-entropy and pure-alnum tokens', () => {
    for (const identifier of [
      'test_should_return_error_when_input_is_invalid',
      'MAX_CONCURRENT_BACKGROUND_WORKER_SLOTS',
      'SKILL_DISCOVERY_EMIT_CANDIDATE_TOOL',
      'ERR_PNPM_UNEXPECTED_STORE_VERSION_MISMATCH',
      'HTTP_200_RESPONSE_BODY_TRUNCATED_AT_LIMIT',
      'test_case_01_should_handle_long_input',
      'my_very_long_snake_case_variable_name_123',
    ]) {
      expect(maskSecrets(identifier), identifier).toBe(identifier)
    }
    expect(maskSecrets('A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6_T3st')).toBe('A1b****')
    expect(maskSecrets('ghp_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA0000')).toBe('ghp****')
    expect(maskSecrets('github_pat_11ABCDEFG0123456789_xyzABC123')).toBe('git****')
    expect(maskSecrets('a1b2c3d4e5f67890a1b2c3d4e5f67890')).toBe('a1b****')
  })
})
