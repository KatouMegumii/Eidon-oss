/**
 * 输入卡右下角那一枚主按钮：
 * 空闲 / 生成中但输入了字 = 发送（生成中发送会排队）；生成中且输入为空 = 停止。
 */
export function ComposerSendButton({
  streaming,
  empty,
  canSend,
  onStop,
}: {
  streaming: boolean
  empty: boolean
  canSend: boolean
  onStop: () => void
}) {
  if (streaming && empty) {
    return (
      <button
        type="button"
        className="agent__send agent__send--stop"
        aria-label="停止"
        data-tooltip="停止"
        onClick={onStop}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <rect x="3" y="3" width="10" height="10" rx="3" fill="currentColor" />
        </svg>
      </button>
    )
  }
  return (
    <button
      type="submit"
      className="agent__send"
      aria-label={streaming ? '排队发送' : '发送'}
      data-tooltip={streaming ? '生成中，发送会排队' : undefined}
      disabled={!canSend}
    >
      {/* 与 DSH 同一枚图标：实心箭头（16×16），不是细线箭头。 */}
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <path
          d="M8.3125 0.980183C8.66767 1.0531 8.97902 1.20418 9.2627 1.43233C9.48724 1.61297 9.73029 1.85793 9.97949 2.10714L14.707 6.83468L13.293 8.24874L9 3.95577V15.0417H7V3.95577L2.70703 8.24874L1.29297 6.83468L6.02051 2.10714C6.26971 1.85793 6.51277 1.61297 6.7373 1.43233C6.97662 1.23986 7.28445 1.04402 7.6875 0.980183C7.8973 0.947006 8.1031 0.95516 8.3125 0.980183Z"
          fill="currentColor"
        />
      </svg>
    </button>
  )
}
