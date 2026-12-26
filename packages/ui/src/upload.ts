export interface UploadedFile {
  name: string
  url: string
  type: string
  size: number
}
export type Transfer = { token?: string; offset?: number }
export type UploadHandler = ((
  file: File,
  context: { transfer?: Transfer; signal: AbortSignal; progress: (percent: number) => void },
) => Promise<string>) & {
  limits?: () => Promise<{ maxSize: number; chunkSize: number; enabled: boolean }>
  cancel?: (state: Transfer) => void
}
export const mediaTypes = 'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm'
export function safeUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false
  try {
    return ['blob:', 'https:', 'http:'].includes(new URL(value, document.baseURI).protocol)
  } catch {
    return false
  }
}
export function accepts(file: File, accept: string) {
  return accept.split(',').some((value) => {
    const rule = value.trim().toLowerCase()
    if (!rule || rule === '*/*') return true
    if (rule.startsWith('.')) return file.name.toLowerCase().endsWith(rule)
    return rule.endsWith('/*') ? file.type.startsWith(rule.slice(0, -1)) : file.type === rule
  })
}
export function fileSize(bytes: number) {
  if (bytes >= 1073741824) return Number((bytes / 1073741824).toFixed(2)) + ' GiB'
  return bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.ceil(bytes / 1024) + ' KB'
}
export function httpUpload(
  endpoint: string,
  options: { headers?: Record<string, string>; field?: string; timeout?: number } = {},
): UploadHandler {
  return (file, { signal, progress }) =>
    new Promise((resolve, reject) => {
      const request = new XMLHttpRequest()
      const cancel = () => request.abort()
      if (signal.aborted) return reject(new Error('上传已取消'))
      request.open('POST', endpoint)
      request.responseType = 'json'
      request.timeout = options.timeout ?? 120000
      for (const [key, value] of Object.entries(options.headers ?? {}))
        request.setRequestHeader(key, value)
      request.upload.onprogress = (e) => {
        if (e.lengthComputable) progress(Math.round((e.loaded / e.total) * 100))
      }
      request.onload = () => {
        const url = request.response?.data?.url ?? request.response?.url
        if (request.status < 200 || request.status >= 300)
          return reject(new Error('上传失败（' + request.status + '）'))
        if (!safeUrl(url)) return reject(new Error('上传接口未返回有效地址'))
        resolve(new URL(url, request.responseURL || endpoint).href)
      }
      request.ontimeout = () => reject(new Error('上传超时，请重试'))
      request.onerror = () => reject(new Error('网络连接失败，请重试'))
      request.onabort = () => reject(new Error('上传已取消'))
      request.onloadend = () => signal.removeEventListener('abort', cancel)
      const body = new FormData()
      body.append(options.field ?? 'file', file)
      signal.addEventListener('abort', cancel, { once: true })
      request.send(body)
    })
}

export function resumableUpload(
  endpoint: string,
  headers: Record<string, string> = {},
): UploadHandler {
  const direct = httpUpload(endpoint, { headers })
  const limits = async () => {
    const response = await fetch(endpoint + '/limits', { headers })
    if (!response.ok) throw Error('无法读取上传限制')
    const { data } = await response.json()
    if (
      !Number.isSafeInteger(data?.chunkSize) ||
      data.chunkSize <= 0 ||
      !Number.isSafeInteger(data.maxSize)
    )
      throw Error('上传配置无效')
    return data as { maxSize: number; chunkSize: number; enabled: boolean }
  }
  const handler: UploadHandler = async (file, context) => {
    const { signal, progress, transfer = {} } = context
    const { enabled, maxSize, chunkSize } = await limits()
    if (!enabled) throw Error('当前不允许上传')
    if (file.size > maxSize) throw Error('文件超过 ' + fileSize(maxSize))
    if (file.size <= chunkSize) return direct(file, context)
    signal.throwIfAborted()
    transfer.token ??= Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('')
    let offset = transfer.offset ?? 0
    while (offset < file.size) {
      const next = Math.min(file.size, offset + chunkSize)
      const body = new FormData()
      body.append('file', file.slice(offset, next, file.type), file.name)
      const url =
        endpoint + '/chunks/' + transfer.token + '?offset=' + offset + '&total=' + file.size
      for (let retry = 0; ; retry++) {
        signal.throwIfAborted()
        const response = await fetch(url, {
          method: 'POST',
          body,
          headers,
          signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
        }).catch(() => null)
        signal.throwIfAborted()
        if (response?.ok) {
          const { data } = await response.json()
          if (data?.url && safeUrl(data.url)) return new URL(data.url, response.url).href
          if (data?.offset !== next) throw Error('分片进度不匹配')
          transfer.offset = offset = next
          progress((offset / file.size) * 100)
          break
        }
        if (response?.status === 400) {
          transfer.offset = 0
          transfer.token = undefined
          throw Error('文件格式或分片无效，请重新上传')
        }
        if (response?.status === 413) throw Error('文件或分片超过上传限制')
        if (
          retry >= 2 ||
          (response && response.status < 500 && ![409, 429, 408].includes(response.status))
        )
          throw Error('分片上传失败，请重试')
        await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** retry))
      }
    }
    throw Error('文件未完成上传')
  }
  handler.limits = limits
  handler.cancel = (state) => {
    if (!state.token) return
    const url = endpoint + '/chunks/' + state.token
    void (async () => {
      for (let i = 0; i < 4; i++) {
        if ((await fetch(url, { method: 'DELETE', headers })).status !== 409) return
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
    })().catch(() => {})
  }
  return handler
}
