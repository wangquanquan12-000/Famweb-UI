import fs from 'node:fs'
import path from 'node:path'
import dotenv from 'dotenv'

export const AUTH_DIR = path.join(__dirname, '..', '.auth')
export const AUTH_FILE = path.join(AUTH_DIR, 'user.json')

// 本地私有配置：e2e/.env.local（已被 .gitignore 的 .env*.local 规则忽略）
dotenv.config({ path: path.join(__dirname, '..', '.env.local'), quiet: true })

export interface E2EAccount {
  /** 不含区号的手机号，纯数字 */
  phone: string
  /** 国际区号，如 +1 */
  dialCode: string
  /** 国家 ISO，如 US；提供时会在国家选择器里切换 */
  countryIso?: string
  /** 验证码，测试环境固定 2026 */
  passcode: string
}

/**
 * 读取测试账号。默认使用用户提供的测试手机号 +86 18284853161（CN），可用 E2E_PHONE 覆盖
 * （可写成 +8618284853161 这种带区号的形式）。E2E_PHONE=none 时返回 null，登录相关用例会跳过。
 */
export function getE2EAccount(): E2EAccount | null {
  // E2E_PHONE=none 可显式关闭登录用例
  const envPhone = (process.env.E2E_PHONE || '').trim()
  if (envPhone.toLowerCase() === 'none') return null
  const raw = envPhone || DEFAULT_E2E_PHONE

  let dialCode = (process.env.E2E_DIAL_CODE || DEFAULT_E2E_DIAL_CODE).trim()
  if (!dialCode.startsWith('+')) dialCode = `+${dialCode}`

  let phone = raw
  if (raw.startsWith('+')) {
    const compact = raw.replace(/[^\d+]/g, '')
    if (compact.startsWith(dialCode)) {
      phone = compact.slice(dialCode.length)
    } else {
      phone = compact.slice(1)
    }
  }
  phone = phone.replace(/\D/g, '')

  // 国家选择器：优先 E2E_COUNTRY_ISO；否则区号是默认 +86 时选 CN，其它区号按区号搜索
  const countryIso =
    process.env.E2E_COUNTRY_ISO?.trim().toUpperCase() ||
    (dialCode === DEFAULT_E2E_DIAL_CODE ? DEFAULT_E2E_COUNTRY_ISO : undefined)

  return {
    phone,
    dialCode,
    countryIso,
    passcode: (process.env.E2E_PASSCODE || '2026').trim(),
  }
}

export function hasSavedAuthState(): boolean {
  return fs.existsSync(AUTH_FILE)
}

/** 用户提供的测试设备 ID（测试环境）。可用 E2E_DEVICE_ID 覆盖 */
export const DEFAULT_E2E_DEVICE_ID = 'web-04c18b65-33fb-4feb-9e71-1ef838f366cb'
/** 用户提供的测试手机号（测试环境，验证码固定 2026）。可用 E2E_PHONE 等覆盖 */
export const DEFAULT_E2E_PHONE = '18284853161'
export const DEFAULT_E2E_DIAL_CODE = '+86'
export const DEFAULT_E2E_COUNTRY_ISO = 'CN'

export function getE2EDeviceId(): string {
  return (process.env.E2E_DEVICE_ID || DEFAULT_E2E_DEVICE_ID).trim()
}
