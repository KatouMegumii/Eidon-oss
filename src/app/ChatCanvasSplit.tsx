import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { Splitter } from '../components/controls/Splitter'
import { usePageProject } from '../components/layout/usePageContext'
import { useShellChrome } from '../components/layout/shellChrome'
import { useAgentStore } from '../store/agentStore'
import { useWindowDragHandler } from '../lib/useWindowDrag'
import { useChatSplitExpand } from '../hooks/useChatSplitExpand'
import { useChatSidebarAbsorb } from '../hooks/useChatSidebarAbsorb'
import { useCanvasPreview } from '../lib/canvasPreview'
import { setChatColumnClosed, useChatColumnClosedInSplit } from '../lib/chatColumn'
import { splitSlidesIn } from '../lib/routeUtils'
import {
  CHAT_SPLIT_WIDTH_DEFAULT,
  CHAT_SPLIT_WIDTH_MAX,
  CHAT_SPLIT_WIDTH_MIN,
  clampChatSplitWidth,
} from '../lib/shellLayout'
import { PageEditorPage } from '../products/canvas'
import { ChatSplitHeader, ShowArtifactsButton } from './ChatSplitHeader'
import { ConversationPage } from '../products/agent'

/**
 * 「对话 | 页面 | 产物」三栏（用户 2026-11-06）。
 *
 * 点右侧产物栏里的一个页面：**不离开对话** —— 对话收成左边那条 320 的竖栏，
 * 页面在对话与产物栏之间打开，产物栏仍在最右。
 *
 * 为什么是 app 层的一条路由、而不是把页面塞进对话页：页面编辑器要 `projectId / pageId`
 * 两个路由参数（`useCanvasEditor` 读 `useParams`），塞进来就得自造一套参数传递；
 * 三栏本身也是"外壳级布局"，正好由 app 组装两个产品（产品之间不许互相 import）。
 *
 * 宽度档和夹取在 `lib/shellLayout`（与两侧栏同一份口径：默认 320、280–360），
 * 拖动只改当场状态，不写 localStorage —— 与两栏一致。
 */
export function ChatCanvasSplit() {
  const { projectId } = useParams<{ projectId: string }>()
  /** 外壳的产物栏按它列这个项目的页面（四栏里不带 `SessionProjectBridge`）。 */
  usePageProject(projectId ?? null)
  const [width, setWidth] = useState(CHAT_SPLIT_WIDTH_DEFAULT)
  /**
   * 对话展开成整屏（用户 2026-11-06）：点了栏头那枚 `panel-right-close`，
   * 编辑区让位、对话一路铺到产物栏 —— 产物栏收着时就是**真**整屏。
   *
   * 这一趟与它对面那趟（点产物里的一页 → 编辑区展开、对话缩回 320）都走动画
   * （`useChatSplitExpand`，与侧栏 / 产物栏同一条缓动，用户 2026-11-09）。
   * 只改当场状态：换一段会话 / 换一个产物页都保持，退出这一屏就复位。
   */
  /**
   * 页面编辑器在预览（用户 2026-11-09："预览应该在右边整个视区预览"）。
   * 预览期间**对话这一栏让位**（`display:none`，不卸载：会话的滚动、草稿都留着），
   * 编辑区于是从对话右缘一直铺到产物栏 —— 产物栏那边同样让位（`useArtifactsPanel`）。
   * 退出预览什么都不用复原：宽度 / 展开状态压根没动过，只是不画。
   *
   * 这一趟的**过渡**也交给 `useChatSplitExpand`（与「对话整屏」同一条缓动 / 时长）——
   * 用户 2026-11-10："现在进入预览这个动画，太生硬了"。
   */
  /** 顶栏整条让给了栏头：左缘让位与产物开关从外壳拿（见 `shellChrome.ts`）。 */
  const chrome = useShellChrome()
  /** 侧栏收起时让出来的宽度（补进对话栏，右缘不动；见 `chatGrowFor` / `useChatSidebarAbsorb`）。 */
  const grow = chrome?.chatGrowWidth ?? 0
  const previewing = useCanvasPreview()
  const location = useLocation()
  /** 这一段会话的 id：栏头那枚标题要拿它改名（地址是权威，`/chat/:sid/canvas/...`）。 */
  const sessionId = /^\/chat\/([^/]+)/.exec(location.pathname)?.[1]
  const columnClosed = useChatColumnClosedInSplit(sessionId)
  const { expanded, setExpanded, anim, splitRef, chatRef } = useChatSplitExpand(
    width + grow,
    previewing,
    { closed: columnClosed, introFrom: splitSlidesIn(location.state) ? 'left' : 'full' },
  )
  useEffect(() => {
    if (columnClosed && (expanded || previewing)) setChatColumnClosed(false)
  }, [columnClosed, expanded, previewing])
  const animating = anim !== null
  /**
   * 动画这一程栏头**冻结在"对话铺满"那一套排版**，并按整宽排版、由栏宽裁切。
   *
   * 用户 2026-11-16："图二我标的那俩还是向内收了"——标的是标题和右侧那枚轨迹按钮。
   * 根因：`expanded` 在动画**起点**就翻过去了，标题立刻按窄栏重排（长标题一下截成
   * "这仨弹窗的字体…"、轨迹按钮当场消失），然后整个栏头再跟着栏宽往内挤一遍。
   * 与左侧栏 `.ws-sidebar__stage` 同一个判据：**容器在动，内容不重排**，只被裁。
   * 于是标题整趟保持原样、右缘那枚一直待在整宽的右端，被栏宽逐帧裁掉；动画走完
   * 才换回窄栏那一套（标题省略 + 会话导航 / 展开键）。
   */
  const headerFull = animating && (anim.fromChat === anim.full || anim.toChat === anim.full)
  const headerExpanded = headerFull ? true : expanded
  /**
   * 展开之后**点了右侧产物里的一页** = 回到四栏（用户 2026-11-06：
   * "这个跟点击右侧页面的功能重复了"）—— 所以展开态不再另给一枚收起键，
   * 点页面就是回去的那条路。整屏对话页那种"什么都没有"的死角不存在：
   * 这一屏本身就有一页在编辑器里，产物列表不会是空的。
   */
  const routeKey = useRef(location.key)
  useEffect(() => {
    if (routeKey.current === location.key) return
    routeKey.current = location.key
    setExpanded(false)
  }, [location.key, setExpanded])
  /** 轨迹开关的状态跟着栏头走（栏头由这一层画，`ConversationPage` 受控接入）。 */
  const [panel, setPanel] = useState<'none' | 'trajectory'>('none')
  const title = useAgentStore((s) => s.sessionTitle)
  const onDrag = useWindowDragHandler()
  /**
   * 侧栏那一趟（收 / 放各 180ms）**只动侧栏**：这一程编辑区钉住、对话栏去吸收，
   * 右缘由布局算出来（恒定值）。给对话栏再写一段宽度动画会让两条动画各自取整、
   * 相加差 0.02px —— 应用内的 WebKit 会把它贴到 1px 上，那枚按钮整趟偏左（用户 2026-11-16）。
   */
  const pageRef = useRef<HTMLDivElement>(null)
  const absorbing = !expanded && !animating && !columnClosed && !!chrome?.sidebarAnimating
  const fixedPage = useChatSidebarAbsorb(pageRef, absorbing)
  const paneWidth = width + grow
  const togglePanel = () => setPanel((p) => (p === 'none' ? 'trajectory' : 'none'))
  /**
   * 展开之后编辑区只**让位**、不卸载（`data-hidden`，不是条件渲染）：画布里的选中与未保存
   * 改动都还在。产物开关也因此挪到对话栏头 —— 编辑区栏头这时候是藏着的。
   */
  const editorTrailing: ReactNode =
    /* 预览期间不给这枚开关：那时候产物栏是被预览压着的，点了也不会显示。 */
    !expanded && !previewing && chrome && !chrome.artifactsOpen ? (
      <ShowArtifactsButton onToggle={chrome.toggleArtifacts} />
    ) : null
  return (
    <div
      ref={splitRef}
      className={`ws-chat-split${expanded && !animating ? ' ws-chat-split--chat-full' : ''}${
        /* 让位的 class 只在**动画走完**之后挂：那一程两栏是显式 px，对话必须还看得见。 */
        previewing && !animating ? ' ws-chat-split--preview' : ''
      }${columnClosed && !expanded && !animating && !previewing ? ' ws-chat-split--chat-closed' : ''}`}
      data-animating={animating ? 'true' : undefined}
    >
      {/* 宽度写在这一层：对话自己按可用宽度排版；动画这一程由 WAAPI 写显式 px
          （`flex:1` 的 `flex-basis:0` 会盖掉 width，所以这一程 `flex:none`）。
          栏头就是这一栏的标题行（用户 2026-11-06）：类型图标 + 会话名，没有二级路径。 */}
      <div
        ref={chatRef}
        className="ws-chat-split__chat"
        style={
          animating
            ? { width: anim.fromChat }
            : expanded
              ? undefined
              : fixedPage !== null
                ? { flex: '1 1 0px' }
                : { width: paneWidth }
        }
      >
        <ChatSplitHeader
          sessionId={sessionId}
          title={title}
          full={headerFull ? anim.full : null}
          expanded={headerExpanded}
          panel={panel}
          onTogglePanel={togglePanel}
          chrome={chrome}
          onDrag={onDrag}
          onExpand={() => setExpanded(true)}
        />
        <ConversationPage embedded panel={panel} onTogglePanel={togglePanel} />
      </div>
      {/* 预览 / 对话栏收起时这条缝也不画：左右两边没有可拖的相对物。 */}
      {!expanded && !previewing && !columnClosed && (
        <Splitter
          axis="col"
          invert
          value={width}
          onChange={(next) => setWidth(clampChatSplitWidth(next))}
          min={CHAT_SPLIT_WIDTH_MIN}
          homeValue={CHAT_SPLIT_WIDTH_DEFAULT}
          step={16}
          ariaValueMax={CHAT_SPLIT_WIDTH_MAX}
          label="调整对话栏宽度"
          title="拖动调整对话栏宽度"
        />
      )}
      <div
        ref={pageRef}
        className="ws-chat-split__page"
        /* 侧栏那一趟：编辑区钉住，让对话栏吸收（右缘一个像素都不动）。 */
        style={fixedPage !== null ? { width: fixedPage, flex: 'none' } : undefined}
        /* 预览优先：哪怕刚才是"对话整屏"，预览期间编辑区也得在（否则整屏空白）。 */
        data-hidden={expanded && !animating && !previewing ? 'true' : undefined}
        /* 画布按这一趟的**目标宽度**算 fit（缩放 + 居中）：揭示过程中内容始终是最终大小、
            最终位置。这一栏自己**不写宽度** —— `flex:1` 跟着对话栏的动画走，终态天然等于静止态。 */
        data-width-target={
          animating && anim.pageTarget !== null && anim.pageTarget > 0
            ? Math.round(anim.pageTarget)
            : undefined
        }
      >
        {/* 中间那块是**同一个页面编辑器**，顶栏画在它自己的栏头里（页面名 + 预览 / 保存 / 删除）；
            产物栏收起后，"显示产物栏"的开关也挪到这里 —— 否则四栏里收起来就打不开了。 */}
        {/* 对话展开成整屏时编辑区只是让位（不卸载），所以这里要明说"它不是打开状态"。 */}
        <PageEditorPage chrome="inline" headerTrailing={editorTrailing} active={!expanded} />
      </div>
    </div>
  )
}
