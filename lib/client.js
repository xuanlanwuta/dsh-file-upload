window.__ModuleLoader__.load({
	id: "dsh-file-upload",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		/**
		 * dsh-file-upload browser half.
		 *
		 * Decorates the host `/file` command with a popupSelect that opens the system
		 * file picker, uploads the selected file to the host HTTP route
		 * `/dsh-file-upload`, and shows an "已上传：<name>" status card in the input
		 * dock above the composer. Runs inside the ModuleLoader factory, so platform
		 * modules come from the frozen module table via require().
		 */
		
		'use strict'
		
		// Platform module: React comes from the loader module table.
		const React = require('react')
		
		const MAX_BYTES = 50 * 1024 * 1024
		
		// Module-level upload state: sessionId -> { name, path, size, mediaType }.
		// The dock component subscribes so a finished upload re-renders its card.
		const uploads = new Map()
		const listeners = new Set()
		
		function notifyUpload(sessionId, info) {
		  uploads.set(sessionId, info)
		  for (const fn of Array.from(listeners)) {
		    try { fn(sessionId) } catch (error) { console.log('dsh-file-upload: listener failed', String(error)) }
		  }
		}
		
		function subscribeUpload(fn) {
		  listeners.add(fn)
		  return () => { listeners.delete(fn) }
		}
		
		function formatSize(bytes) {
		  const value = Number(bytes || 0)
		  if (value < 1024) return `${value} B`
		  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
		  return `${(value / (1024 * 1024)).toFixed(1)} MB`
		}
		
		/** The input-dock status card shown after a successful upload. */
		function UploadStatusDock(props) {
		  const sessionId = props.sessionId
		  const [info, setInfo] = React.useState(uploads.get(sessionId) || null)
		  const [busy, setBusy] = React.useState(false)
		  const [error, setError] = React.useState(null)
		  React.useEffect(() => subscribeUpload((sid) => {
		    if (sid === sessionId) setInfo(uploads.get(sessionId) || null)
		  }), [sessionId])
		  if (!info) return null
		  const onRemove = async () => {
		    if (busy) return
		    setBusy(true)
		    setError(null)
		    try {
		      await deleteFile(sessionId, info.name)
		      uploads.delete(sessionId)
		      setInfo(null)
		    } catch (e) {
		      setError(e instanceof Error ? e.message : String(e))
		    } finally {
		      setBusy(false)
		    }
		  }
		  return React.createElement('div', { className: 'dsh-file-upload-status', role: 'status' },
		    React.createElement('span', { className: 'dsh-file-upload-status-ok' }, '✓'),
		    React.createElement('span', { className: 'dsh-file-upload-status-label' }, '已上传：'),
		    React.createElement('span', { className: 'dsh-file-upload-status-name' }, info.name),
		    React.createElement('span', { className: 'dsh-file-upload-status-size' }, `(${formatSize(info.size)})`),
		    React.createElement('button', {
		      type: 'button',
		      className: 'dsh-file-upload-status-remove',
		      onClick: onRemove,
		      disabled: busy,
		      title: '删除该文件',
		      'aria-label': `删除已上传的文件 ${info.name}`,
		    }, busy ? '…' : '✕'),
		    error !== null
		      ? React.createElement('span', { className: 'dsh-file-upload-status-error' }, error)
		      : null,
		  )
		}
		
		/** Open the system file picker and resolve with the chosen File. */
		function pickFile() {
		  return new Promise((resolve, reject) => {
		    if (typeof document === 'undefined') {
		      reject(new Error('当前环境不支持文件选择'))
		      return
		    }
		    const input = document.createElement('input')
		    input.type = 'file'
		    input.style.display = 'none'
		    document.body.appendChild(input)
		    input.addEventListener('change', () => {
		      const file = input.files && input.files[0]
		      input.remove()
		      if (file) resolve(file)
		      else reject(new Error('未选择文件'))
		    })
		    input.addEventListener('cancel', () => {
		      input.remove()
		      reject(new Error('已取消选择'))
		    })
		    input.click()
		  })
		}
		
		/** Read a File as a base64 data URL and strip the data: prefix. */
		function readAsBase64(file) {
		  return new Promise((resolve, reject) => {
		    const reader = new FileReader()
		    reader.onload = () => {
		      const dataUrl = String(reader.result || '')
		      const comma = dataUrl.indexOf(',')
		      resolve(comma === -1 ? dataUrl : dataUrl.slice(comma + 1))
		    }
		    reader.onerror = () => reject(new Error('读取文件失败'))
		    reader.readAsDataURL(file)
		  })
		}
		
		/** Upload a file to the host HTTP route. */
		async function uploadFile(sessionId, file) {
		  if (file.size > MAX_BYTES) throw new Error(`文件过大（${formatSize(file.size)}），最大 50MB`)
		  const base64 = await readAsBase64(file)
		  const response = await fetch('/dsh-file-upload', {
		    method: 'POST',
		    headers: { 'Content-Type': 'application/json' },
		    body: JSON.stringify({
		      sessionId,
		      name: file.name,
		      mediaType: file.type || 'application/octet-stream',
		      size: file.size,
		      base64,
		    }),
		  })
		  const result = await response.json()
		  if (!result || result.ok !== true) throw new Error((result && result.error) || '上传失败')
		  return result
		}
		
		/** Delete an uploaded file on the host (manifest + disk). */
		async function deleteFile(sessionId, name) {
		  const response = await fetch('/dsh-file-upload', {
		    method: 'DELETE',
		    headers: { 'Content-Type': 'application/json' },
		    body: JSON.stringify({ sessionId, name }),
		  })
		  const result = await response.json()
		  if (!result || result.ok !== true) throw new Error((result && result.error) || '删除失败')
		  return result
		}
		
		/**
		 * Browser plugin body: register the dock status card and decorate /file.
		 * @param ctx - client root context.
		 */
		function apply(ctx) {
		  // 1) Input-dock status card styles (kept here so no CSS file is needed).
		  if (typeof document !== 'undefined') {
		    const styleId = 'dsh-file-upload-status-css'
		    if (document.getElementById(styleId) === null) {
		      const style = document.createElement('style')
		      style.id = styleId
		      style.textContent = `
		.dsh-file-upload-status {
		  box-sizing: border-box;
		  flex: none;
		  margin: 0 auto;
		  width: calc(100% - var(--dsh-composer-side-clearance) - var(--dsh-composer-side-clearance) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset));
		  max-width: calc(var(--dsh-composer-card-max-width) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset));
		  display: flex;
		  align-items: center;
		  gap: 8px;
		  padding: 6px 12px;
		  border: 1px solid var(--dsw-alias-border-l1);
		  border-radius: 12px;
		  background: var(--dsw-specific-tip);
		  font-size: 13px;
		  line-height: 20px;
		  color: var(--dsw-alias-label-secondary);
		}
		.dsh-file-upload-status-ok { color: var(--dsw-alias-state-success-primary); font-weight: 600; }
		.dsh-file-upload-status-label { color: var(--dsw-alias-label-secondary); }
		.dsh-file-upload-status-name { font-weight: 500; color: var(--dsw-alias-label-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
		.dsh-file-upload-status-size { color: var(--dsw-alias-label-tertiary); }
		.dsh-file-upload-status-remove {
		  flex: none;
		  margin-left: auto;
		  display: grid;
		  place-items: center;
		  width: 20px;
		  height: 20px;
		  padding: 0;
		  border: none;
		  border-radius: 50%;
		  background: transparent;
		  color: var(--dsw-alias-label-tertiary);
		  font-size: 12px;
		  line-height: 1;
		  cursor: pointer;
		  transition: background-color 100ms ease, color 100ms ease;
		}
		.dsh-file-upload-status-remove:hover { background: var(--dsw-alias-interactive-bg-hover-danger); color: var(--dsw-alias-state-error-primary); }
		.dsh-file-upload-status-remove:disabled { opacity: 0.5; cursor: default; }
		.dsh-file-upload-status-error { color: var(--dsw-alias-state-error-primary); font-size: 12px; }
		`
		      document.head.appendChild(style)
		    }
		  }
		
		  // 2) Input-dock status card (renders null until an upload succeeds).
		  const slots = ctx.get('slots')
		  if (slots !== undefined) {
		    slots.inject('conversation.input.dock', () => slots.register(
		      { name: 'conversation.input.dock', id: 'file-upload-status', order: 30 },
		      UploadStatusDock,
		    ))
		  }
		
		  // 3) Decorate the host /file command: bare invocation opens the file picker.
		  const commandUi = ctx.get('commandUi')
		  if (commandUi === undefined) return
		  ctx.effect(() => commandUi.decorate({
		    name: 'file',
		    available: () => true,
		    ui: {
		      kind: 'popupSelect',
		      options: async () => [{
		        id: 'pick',
		        label: '从设备选择文件…',
		        detail: '打开系统文件选择器，支持任意类型（最大 50MB）',
		      }],
		      onSelect: async (option, session) => {
		        const file = await pickFile()
		        const result = await uploadFile(session.sessionId, file)
		        notifyUpload(session.sessionId, {
		          name: result.name,
		          path: result.path,
		          size: result.size,
		          mediaType: result.mediaType,
		        })
		      },
		    },
		  }), 'dsh-file-upload: /file decoration')
		}
		
		module.exports = { apply }
		
		return module.exports;
	}
});
