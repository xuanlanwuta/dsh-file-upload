/**
 * dsh-file-upload host half.
 *
 * Registers the /file slash command (headless fallback), an HTTP upload route
 * that persists browser-uploaded files under the device tmp directory with a
 * per-session manifest, and the model-facing `session_files` tool that lists /
 * reads those files. The browser half ships via exports["./client"].
 *
 * Deliberately imports no @deepseek-ai runtime packages: the tool definition
 * is written in compiled JSON-Schema form (what defineTool produces), so the
 * plugin loads with zero external resolution beyond the host services it
 * injects (commands, webServer, fs, shell — all supplied by the composition).
 */

/** Maximum accepted upload size (bytes). */
const MAX_BYTES = 50 * 1024 * 1024
/** Root upload directory under the device tmp. */
const ROOT = '/tmp/dsh-file-uploads'

/**
 * Sanitize a user-supplied file name: keep letters/numbers/dot/underscore/
 * dash only, strip leading dots (path traversal), cap length.
 */
function sanitizeName(name) {
  const raw = String(name === undefined || name === null ? '' : name)
    .replace(/[^\p{L}\p{N}._\-\s]/gu, '_')
    .replace(/\s+/gu, '_')
    .replace(/^\.+/u, '')
    .slice(0, 120)
  return raw === '' ? 'uploaded-file' : raw
}

/** Read the whole request body as a UTF-8 string (bounded). */
function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    let aborted = false
    req.on('data', (chunk) => {
      if (aborted) return
      total += chunk.length
      if (total > maxBytes) {
        aborted = true
        reject(new Error('request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (!aborted) resolve(Buffer.concat(chunks).toString('utf8'))
    })
    req.on('error', reject)
  })
}

/** Read the per-session manifest, or an empty file list when absent. */
async function readManifest(fs, dir) {
  try {
    const target = await fs.resolve(`${dir}/manifest.json`)
    const info = await fs.stat(target)
    if (info === undefined) return { files: [] }
    const text = await fs.readText(target)
    const parsed = JSON.parse(text)
    if (parsed && Array.isArray(parsed.files)) return parsed
  } catch {
    // fall through to an empty manifest
  }
  return { files: [] }
}

/** Write the per-session manifest atomically. */
async function writeManifest(fs, dir, manifest) {
  const target = await fs.resolve(`${dir}/manifest.json`)
  await fs.writeText(target, JSON.stringify(manifest, null, 2))
}

/**
 * Delete one uploaded file: remove it from the manifest and unlink the disk
 * file. Returns the removed entry, or null when the name is unknown.
 */
async function removeManifestFile(fs, shell, dir, name) {
  const manifest = await readManifest(fs, dir)
  const entry = manifest.files.find((f) => f.name === name)
  if (entry === undefined) return null
  manifest.files = manifest.files.filter((f) => f.name !== name)
  await writeManifest(fs, dir, manifest)
  const rm = await shell.run(shell.resolve({
    command: `rm -f ${JSON.stringify(entry.path)}`,
    timeoutMs: 10000,
    stdoutMaxBytes: 4096,
  }))
  if (rm.exitCode !== 0) throw new Error(`删除文件失败: ${rm.stderr || ''}`)
  return entry
}

/** Render the session_files tool output to model-facing text. */
function renderToolResult(value) {
  if (value.error) return [{ type: 'text', text: `session_files: ${value.error}` }]
  if (value.text) return [{ type: 'text', text: value.text }]
  const files = value.files || []
  if (files.length === 0) {
    return [{ type: 'text', text: '当前会话还没有通过 /file 上传的文件。' }]
  }
  const lines = files.map((f) => {
    const when = new Date(f.addedAt).toLocaleString()
    return `- ${f.name}  (${f.mediaType}, ${f.size} bytes, ${when})\n  路径: ${f.path}`
  })
  return [{ type: 'text', text: `当前会话已上传 ${files.length} 个文件：\n${lines.join('\n')}` }]
}

export const name = 'dsh-file-upload'

/** Required services: commands, web server, filesystem, shell. */
export const inject = ['commands', 'webServer', 'fs', 'shell', 'tools']

/**
 * Register the /file command, the upload route, and the session_files tool.
 * @param ctx - host context.
 */
export function apply(ctx) {
  // 1) /file slash command: headless fallback (the browser half decorates this
  // command to open the file picker).
  ctx.commands.register({
    name: 'file',
    description: '从设备选择文件上传到当前会话（浏览器中触发文件选择器）',
    handler: () => ({
      kind: 'success',
      text: '请在浏览器界面输入 /file 并选择文件；纯终端环境无法打开系统文件选择器。',
    }),
  })

  // 2) HTTP route: POST uploads { sessionId, name, mediaType, size, base64 };
  //    DELETE removes one uploaded file by { sessionId, name }.
  ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-file-upload',
    handler: async (req, res) => {
      try {
        if (req.method === 'DELETE') {
          const body = await readBody(req, 64 * 1024)
          const payload = JSON.parse(body)
          const sessionId = String(payload.sessionId || '')
          const name = sanitizeName(payload.name)
          if (sessionId === '' || name === '') throw new Error('缺少会话标识或文件名')
          const removed = await removeManifestFile(ctx.fs, ctx.shell, `${ROOT}/${sessionId}`, name)
          if (removed === null) throw new Error(`会话中没有名为 "${name}" 的文件`)
          res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          res.end(JSON.stringify({ ok: true, name: removed.name }))
          return
        }
        if (req.method !== 'POST') {
          res.writeHead(405, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ ok: false, error: 'method not allowed' }))
          return
        }
        // Bound the body: base64 inflates ~4/3, so cap above MAX_BYTES.
        const body = await readBody(req, MAX_BYTES * 2)
        const payload = JSON.parse(body)
        const sessionId = String(payload.sessionId || '')
        const mediaType = String(payload.mediaType || 'application/octet-stream')
        const size = Number(payload.size || 0)
        const base64 = String(payload.base64 || '')
        if (sessionId === '') throw new Error('缺少会话标识')
        if (size <= 0 || size > MAX_BYTES) throw new Error('文件大小超出限制（最大 50MB）')
        if (base64 === '') throw new Error('缺少文件内容')
        const name = sanitizeName(payload.name)

        const dir = `${ROOT}/${sessionId}`
        const filePath = `${dir}/${name}`
        const mk = await ctx.shell.run(ctx.shell.resolve({
          command: `mkdir -p ${JSON.stringify(dir)}`,
          timeoutMs: 10000,
          stdoutMaxBytes: 4096,
        }))
        if (mk.exitCode !== 0) throw new Error(`创建上传目录失败: ${mk.stderr || ''}`)
        const w = await ctx.shell.run(ctx.shell.resolve({
          command: `base64 -d > ${JSON.stringify(filePath)}`,
          stdin: base64,
          timeoutMs: 60000,
          stdoutMaxBytes: 4096,
        }))
        if (w.exitCode !== 0) throw new Error(`写入文件失败: ${w.stderr || ''}`)

        const manifest = await readManifest(ctx.fs, dir)
        manifest.files = manifest.files.filter((f) => f.name !== name)
        manifest.files.push({ name, path: filePath, mediaType, size, addedAt: Date.now() })
        await writeManifest(ctx.fs, dir, manifest)

        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify({ ok: true, name, path: filePath, mediaType, size }))
      } catch (error) {
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }))
      }
    },
  })

  // 3) session_files tool: list/read the current session's uploaded files.
  // Written in compiled JSON-Schema form (equivalent to defineTool output).
  ctx.tools.register({
    name: 'session_files',
    description: '列出当前会话通过 /file 命令上传到设备 tmp 目录的文件（名称、类型、大小、绝对路径），或读取其中一个文本文件的内容。当用户提到“阅读文档/文件”或要求处理某个上传的文件时，先调用此工具（action=list）查看会话有哪些文件。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'read'], description: 'list=列出会话已上传的文件；read=读取一个文件的内容' },
        file: { type: 'string', description: '要读取的文件名（action=read 时必填，来自 list 的 name）' },
      },
      required: ['action'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          files: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                name: { type: 'string' },
                path: { type: 'string' },
                mediaType: { type: 'string' },
                size: { type: 'number' },
                addedAt: { type: 'number' },
              },
            },
          },
          text: { type: 'string' },
          error: { type: 'string' },
        },
      },
      render: (args, value) => renderToolResult(value),
    },
    async execute(args, exec) {
      const agent = exec.agent
      const sessionId = agent && agent.session ? agent.session.id : undefined
      if (sessionId === undefined) return { error: '无法确定当前会话' }
      const manifest = await readManifest(ctx.fs, `${ROOT}/${sessionId}`)
      if (args.action === 'read') {
        const name = String(args.file || '')
        const entry = manifest.files.find((f) => f.name === name)
        if (entry === undefined) return { error: `会话中没有名为 "${name}" 的文件` }
        try {
          const target = await ctx.fs.resolve(entry.path)
          const text = await ctx.fs.readText(target)
          return { files: manifest.files, text: `文件 ${entry.path} 的内容：\n${text}` }
        } catch {
          return { error: `"${entry.name}" 不是可读文本（二进制文件），可用 read_image / bash 等其他工具查看` }
        }
      }
      return { files: manifest.files }
    },
  })
}
