/**
 * dsh-qweather Host 模块：qweather 工具定义。
 */
import { ACTIONS, OUTPUT_SCHEMA } from './constants.js'
import { missingSettings } from './settings.js'
import { buildBotSummary } from './bot.js'
import { runReport } from './reports.js'

const TOOL_DESCRIPTION = [
  '和风天气 (QWeather) 查询。',
  'action：summary 结构化天气汇总（JSON，含实况 / 今日 / 逐小时 / 多日 / 空气质量 / 预警，适合 bot 直接读取后总结）；',
  'current 实时天气（附生效预警摘要）；hourly 逐小时天气；daily 每日天气（含日出日落与月相）；alerts 预警详情；',
  'air 空气质量（scope=now 实时 / hourly 未来 24 小时 / daily 未来 3 天）；indices 生活指数；minutely 未来两小时分钟级降水；',
  'astro 日出日落与月相；solar 太阳高度角与方位角；lookup 地理检索（kind=city 城市 / top 热门城市 / poi 景点与潮汐站 / nearby 周边搜）；',
  'history 时光机（最近 10 天、不含今天的历史天气）。',
  'summary 返回 JSON（同时放在 data 字段）；其余 action 返回整理好的文字报告，可直接引用其中的数值和时间。',
].join('\n')

export function toolDefinition(state, settings) {
  return {
    name: 'qweather',
    description: TOOL_DESCRIPTION,
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ACTIONS,
          description: '要查询的数据种类。',
        },
        location: {
          type: 'string',
          description:
            '地点：城市名、和风天气 LocationID，或“经度,纬度”（如 116.41,39.92）。省略时用插件配置里的默认位置；history 需要 LocationID。',
        },
        kind: {
          type: 'string',
          enum: ['city', 'top', 'poi', 'nearby'],
          description: 'lookup 专用：city 城市搜索（默认）、top 热门城市、poi 景点或潮汐站、nearby 以 location 为圆心的周边检索。',
        },
        scope: {
          type: 'string',
          enum: ['now', 'hourly', 'daily'],
          description: 'air 专用：now 实时（默认）、hourly 未来 24 小时、daily 未来 3 天。',
        },
        poiType: {
          type: 'string',
          enum: ['scenic', 'TSTA'],
          description: 'lookup kind=poi/nearby 专用：scenic 景点（默认）、TSTA 潮汐站点。',
        },
        radius: {
          type: 'integer',
          minimum: 1,
          maximum: 50,
          description: 'lookup kind=nearby 专用：检索半径，单位公里，1–50，默认 5。',
        },
        count: {
          type: 'integer',
          minimum: 1,
          maximum: 20,
          description: 'lookup 专用：返回条数上限，1–20。city 默认 8，top/poi/nearby 默认 10。',
        },
        hours: {
          type: 'integer',
          minimum: 1,
          maximum: 48,
          description: 'hourly 专用：预报小时数，1–48，默认 24。',
        },
        days: {
          type: 'integer',
          minimum: 1,
          maximum: 10,
          description: 'daily 专用：预报天数，1–10，默认 7。indices 也可传 3 表示未来三天；air scope=daily 最多 3 天。',
        },
        date: {
          type: 'string',
          description:
            'astro / solar 专用：日期 yyyyMMdd，最长未来 60 天，默认当天。history 专用：历史日期 yyyyMMdd，只能是最近 10 天且不含今天，默认昨天。',
        },
        time: {
          type: 'string',
          description: 'solar 专用：当地时间 HHmm（如 1530）。默认当前时间。',
        },
        types: {
          type: 'array',
          items: { type: 'integer', minimum: 0, maximum: 16 },
          description: 'indices 专用：指数类型 ID 列表（1 运动、2 洗车、3 穿衣、5 紫外线、9 感冒等）。省略表示全部类型。',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }],
    },
    presentCall: (args) => ({
      card: 'generic',
      title: `和风天气 · ${String(args?.action ?? 'current')}`,
      kind: 'fetch',
      rawInput: args,
    }),
    isConcurrencySafe: () => true,
    async execute(args) {
      const input = args && typeof args === 'object' ? args : {}
      const action = String(input.action ?? 'current')
      if (!ACTIONS.includes(action)) {
        throw new Error(`未知 action「${action}」。可用：${ACTIONS.join('、')}`)
      }
      const missing = missingSettings(settings)
      if (missing.length) {
        throw new Error(
          `和风天气插件尚未配置完整，缺少：${missing.join('、')}。请在天气胶囊的「设置 → 凭据」里填写并保存，设置存于 dsh-qweather-userprofile.yml。`,
        )
      }
      if (action === 'summary') {
        const payload = await buildBotSummary(state, settings, input)
        return { action: 'summary', location: payload.location, text: JSON.stringify(payload), data: payload }
      }
      const report = await runReport(state, settings, action, input)
      return { action, location: report.location, text: report.text }
    },
  }
}
