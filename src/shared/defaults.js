// Shared data model defaults used by both console and output.
// All durations/positions are in seconds / percent (0-100).

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

// Default per-clip style. Units in the OUTPUT reference resolution.
export function defaultStyle() {
  return {
    fontFamily: 'system-ui, "PingFang SC", "Microsoft YaHei", sans-serif',
    fontSize: 72,            // px, relative to output reference height
    fontWeight: 700,
    color: '#ffffff',
    background: {
      enabled: false,
      color: '#000000',
      opacity: 0.6,
      radius: 0,             // px
      padding: 24,           // px
    },
    stroke: {                // 描边
      enabled: false,
      color: '#000000',
      width: 6,              // px
    },
    shadow: {                // 阴影
      enabled: true,
      color: '#000000',
      blur: 12,              // px
      offsetX: 0,
      offsetY: 8,
    },
    lineHeight: 1.25,
    letterSpacing: 0,        // px
    uppercase: false,
    align: 'center',         // left | center | right  → 单行时决定横向上以哪个点“顶出去”
    wrap: false,             // 是否自动换行；false 表示单行不换行、直接顶出去
    entry: 'fade',           // 出现效果: fade | typewriter | none | slide-up | slide-down | slide-left | slide-right | zoom
    anchor: 'center',        // which point of the box the position refers to
    position: { x: 50, y: 88 }, // percent of output viewport
    maxWidthPercent: 90,     // w截断宽度仅当自动换行时生效（% of output width）
    fadeIn: 0.4,             // seconds
    fadeOut: 0.4,            // seconds
  };
}

export function defaultClip(start = 0, duration = 4, text = '字幕文字', style = null) {
  return {
    id: uid('clip'),
    text,
    start,
    duration,
    // A clip's style is a PARTIAL override on top of its track's master style.
    // An empty style means "inherit everything from the track master".
    style: style || {},
  };
}

export function defaultTrack(name = '轨道') {
  return {
    id: uid('track'),
    name,
    clips: [],
    // Master style for the whole track: the base every clip inherits.
    // Individual clips may override it per-field.
    style: defaultStyle(),
  };
}

export function defaultOutput() {
  return {
    width: 1920,
    height: 1080,
    background: 'transparent', // 'transparent' | css color string
  };
}

export function defaultTimeline(name = '新时间线') {
  return {
    id: uid('tl'),
    name,
    duration: 60,
    tracks: [defaultTrack('轨道 1'), defaultTrack('轨道 2')],
    output: defaultOutput(),
  };
}

export function defaultProject() {
  return {
    version: 1,
    timelines: [defaultTimeline('示例时间线')],
  };
}

// Deep-clone helper for style objects so edits never mutate shared defaults.
export function cloneStyle(style) {
  return JSON.parse(JSON.stringify(style));
}
