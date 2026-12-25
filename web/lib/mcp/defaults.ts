/** Codex 生图、生视频、生音频没有指定模型时用的默认模型（工具与页面说明共用）。 */
export const DEFAULT_IMAGE = 'gpt-image-2.5-flare', DEFAULT_VIDEO = 'seedance-select-mini', DEFAULT_SPEECH = 'seed-tts-3.0', DEFAULT_AUDIO = 'seed-audio-1.5'
/** 常用音色：用户说名字，工具换成上游的 voice_id。第一个是默认音色。 */
export const VOICES: Record<string, string> = { 活泼女声: '7366933865698431515', 动漫海绵: '6954271730848240136', 生动解说: '7592679314714268186', 精品有声书: '7592679474223649318' }
