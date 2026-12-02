import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  appNavigate,
  currentPathname,
  getPageBridge,
  registerNavigator,
  registerPageBridge,
  registerPathnameSource,
  type PageBridge,
} from './bridges'
import { resetPageBridge, resetNavigator } from './bridges.testkit'

beforeEach(() => {
  resetNavigator()
  resetPageBridge()
})

describe('导航桥 —— 非组件代码请求跳转', () => {
  it('**没人接就返回 false**（调用方据此说"请自己打开"，而不是假装跳了）', () => {
    expect(appNavigate('/projects/p1/canvas/pg1')).toBe(false)
  })

  it('登记之后会真的调用，并返回 true', () => {
    const navigate = vi.fn()
    registerNavigator(navigate)
    expect(appNavigate('/x')).toBe(true)
    expect(navigate).toHaveBeenCalledWith('/x')
  })

  it('注销之后又回到"没人接"', () => {
    const navigate = vi.fn()
    const off = registerNavigator(navigate)
    off()
    expect(appNavigate('/x')).toBe(false)
    expect(navigate).not.toHaveBeenCalled()
  })

  it('注销可以调用两次；也不会误清掉后来登记的那个', () => {
    const first = vi.fn()
    const second = vi.fn()
    const offFirst = registerNavigator(first)
    registerNavigator(second)
    offFirst() // 老的注销函数不该把新的清掉
    offFirst()
    appNavigate('/y')
    expect(second).toHaveBeenCalledWith('/y')
    expect(first).not.toHaveBeenCalled()
  })
})

describe('导航桥 —— 当前路径（`currentView` 的读取口）', () => {
  it('没人登记时退回 window.location（jsdom / 非路由环境）', () => {
    expect(currentPathname()).toBe(window.location.pathname)
  })

  it('壳登记之后读到的是壳给的值（不是 window.location）', () => {
    registerPathnameSource(() => '/projects/p1/canvas/pg1')
    expect(currentPathname()).toBe('/projects/p1/canvas/pg1')
  })

  it('注销之后回到兜底；注销两次也安全', () => {
    const off = registerPathnameSource(() => '/x')
    off()
    off()
    expect(currentPathname()).toBe(window.location.pathname)
  })

  it('后登记的那个不会被老注销函数清掉', () => {
    const offFirst = registerPathnameSource(() => '/old')
    registerPathnameSource(() => '/new')
    offFirst()
    expect(currentPathname()).toBe('/new')
  })
})

describe('页面桥 —— agent 的写操作走编辑器（可撤销）', () => {
  it('没人登记时返回 null（工具据此说"请先打开页面"，不找别的路）', () => {
    expect(getPageBridge()).toBeNull()
  })

  it('登记后拿到同一个句柄；注销后回到 null；注销两次也安全', () => {
    const handle = { pageId: 'pg1' } as unknown as PageBridge
    const off = registerPageBridge(handle)
    expect(getPageBridge()).toBe(handle)
    off()
    off()
    expect(getPageBridge()).toBeNull()
  })

  it('后登记的那个不会被老注销函数清掉（StrictMode 双挂载）', () => {
    const first = { pageId: 'a' } as unknown as PageBridge
    const second = { pageId: 'b' } as unknown as PageBridge
    const offFirst = registerPageBridge(first)
    registerPageBridge(second)
    offFirst()
    expect(getPageBridge()).toBe(second)
  })
})
