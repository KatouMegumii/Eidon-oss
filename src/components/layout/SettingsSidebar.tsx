import { useMemo, useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import {
  Search,
  ArrowLeft,
  Settings2,
  AppWindow,
  Code,
  LayoutDashboard,
  Cpu,
  LayoutGrid,
  Brain,
  Sun,
  FolderOpen,
  X,
  ChartNoAxesColumn,
} from 'lucide-react'
import { ROUTES } from '../../lib/routeUtils'
import { lastAppRoute } from '../../lib/lastAppRoute'
import { Input } from '../controls/Input'

interface NavItem {
  id: string
  label: string
  icon: React.ReactNode
  to?: string
  disabled?: boolean
}
interface NavGroup {
  title: string
  items: NavItem[]
}

const icon = (node: React.ReactNode) => <span className="ss-nav__icon">{node}</span>

const GROUPS: NavGroup[] = [
  {
    title: '个人',
    items: [
      {
        id: 'stats',
        label: '统计与凭证',
        icon: icon(<ChartNoAxesColumn size={15} />),
        to: ROUTES.settingsStats,
      },
      { id: 'appearance', label: '外观', icon: icon(<Sun size={15} />), to: ROUTES.settings },
      {
        id: 'workspace',
        label: '工作区',
        icon: icon(<FolderOpen size={15} />),
        to: ROUTES.settingsWorkspace,
      },
      { id: 'general', label: '常规', icon: icon(<Settings2 size={15} />), disabled: true },
      { id: 'memory', label: '记忆', icon: icon(<Brain size={15} />), to: ROUTES.settingsMemory },
      { id: 'voice', label: '语音', icon: icon(<LayoutGrid size={15} />), disabled: true },
    ],
  },
  {
    // 「快捷键」是**独立一个大项**（跟 个人 / 环境 同级），下面按作用域分子项
    // —— 用户 2026-10-10："我想要的快捷键，是独立一个大项……然后下面有子项，
    // 去设置软件本体的（如果软件本体没有，就暂时留个位置）、ide、编辑页面的"。
    // 三项各用**各自的图标**（用户同日："找对应的不同 lucide Icon 来代表"）：
    // 应用窗口 / 代码 / 面板布局。
    title: '快捷键',
    items: [
      {
        id: 'shortcuts-app',
        label: 'Eidon',
        icon: icon(<AppWindow size={15} />),
        to: ROUTES.settingsShortcutsApp,
      },
      {
        id: 'shortcuts-editor',
        label: '代码编辑器',
        icon: icon(<Code size={15} />),
        to: ROUTES.settingsShortcutsEditor,
      },
      {
        id: 'shortcuts-canvas',
        label: '页面编辑器',
        icon: icon(<LayoutDashboard size={15} />),
        to: ROUTES.settingsShortcutsCanvas,
      },
    ],
  },
  {
    title: '环境',
    items: [
      { id: 'computer', label: '操作电脑', icon: icon(<Cpu size={15} />), disabled: true },
      { id: 'browser', label: '操作浏览器', icon: icon(<Cpu size={15} />), disabled: true },
      { id: 'runtime', label: '运行环境', icon: icon(<Cpu size={15} />), disabled: true },
    ],
  },
]

export function SettingsSidebar() {
  const nav = useNavigate()
  const { pathname } = useLocation()
  const [query, setQuery] = useState('')

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return GROUPS
    return GROUPS.map((g) => ({
      ...g,
      items: g.items.filter((it) => it.label.toLowerCase().includes(q)),
    })).filter((g) => g.items.length > 0)
  }, [query])

  const go = (to?: string) => {
    if (to) nav(to)
  }

  return (
    <div className="ss-nav">
      {/* 回**进设置之前那一页**（通常是会话），不是死跳首页 —— 首页是空的。 */}
      <button className="ss-nav__back" onClick={() => nav(lastAppRoute())}>
        <ArrowLeft size={15} />
        <span>返回应用</span>
      </button>

      <div className={`ss-nav__search${query ? ' ss-nav__search--filled' : ''}`}>
        <Search size={14} className="ss-nav__search-icon" />
        <Input
          className="ss-nav__search-input"
          placeholder="搜索设置..."
          aria-label="搜索设置"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button
            type="button"
            className="ss-nav__search-clear"
            onClick={() => setQuery('')}
            aria-label="清除搜索"
          >
            <X size={13} />
          </button>
        )}
      </div>

      <div className="ss-nav__body">
        {filteredGroups.length > 0 ? (
          filteredGroups.map((g) => (
            <div className="ss-nav__group" key={g.title}>
              <p className="ss-nav__group-title">{g.title}</p>
              <div className="ss-nav__items">
                {g.items.map((it) => {
                  const active = it.to === pathname
                  return (
                    <button
                      key={it.id}
                      className={`ss-nav__item${active ? ' ss-nav__item--active' : ''}${it.disabled ? ' ss-nav__item--disabled' : ''}`}
                      disabled={it.disabled}
                      onClick={() => go(it.to)}
                    >
                      {it.icon}
                      <span>{it.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          ))
        ) : (
          <p className="ss-nav__empty">没有匹配的设置</p>
        )}
      </div>
    </div>
  )
}
