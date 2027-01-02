// dsh-qweather Host 模块：插件自己的错误类型（带机器可读的 code）
export class QWeatherError extends Error {
  constructor(message, code) {
    super(message)
    this.name = 'QWeatherError'
    this.code = code ?? 'ERROR'
  }
}

// 避免 node:fs 的 EACCES/ENOENT 把用户目录或 profile 路径经界面外泄
export function safeErrorText(error) {
  return String(error?.message ?? error ?? '')
    .replace(/file:\/\/[^\s"'<>]+/gi, '<path>')
    .replace(/[A-Za-z]:[\\/][^\s"'<>]+|\\\\[^\s"'<>]+/g, '<path>')
    .replace(/\b[A-Za-z]:[^\s"'<>\\/]+/g, '<path>')
    .replace(/(^|[\s"'([{=,])\/[^\s"'<>]+/g, '$1<path>')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 160)
}
