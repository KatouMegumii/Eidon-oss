import { invoke } from './invoke'

/**
 * 本机资料（OS-05）：Eidon 是本地应用、不登录，"账户"就是这台机器上的一个名字。
 * 存在应用级库（换工作区不换人）；用户没改过时是系统用户名（`is_default`）。
 * 侧栏与设置「账户」只读这一份。
 */
export interface LocalProfile {
  name: string
  is_default: boolean
}

export const localProfileApi = {
  get: () => invoke<LocalProfile>('local_profile_get'),
  /** 空串 = 回到系统用户名。返回存下去的那份。 */
  set: (name: string) => invoke<LocalProfile>('local_profile_set', { name }),
}
