/**
 * dsh-qweather Host 模块：插件自己的错误类型（带机器可读的 code）。
 */
export class QWeatherError extends Error {
  constructor(message, code) {
    super(message)
    this.name = 'QWeatherError'
    this.code = code ?? 'ERROR'
  }
}
