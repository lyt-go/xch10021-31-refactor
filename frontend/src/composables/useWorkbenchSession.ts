/** 共享工作台会话：登记、业务动作和回执回刷统一归属到发起它们的工作台实例。 */
import { getCurrentInstance, onBeforeUnmount, ref } from 'vue'

import {
  createEntry,
  listEntries,
  runAction as postAction,
} from '@/api/backend-service'
import type { EntryRow, ModuleMeta } from '@/data/types'

/**
 * 一次业务动作在发起时刻的快照。
 * 模块、记录编号和动作都以发起页为准：回执到达时不再读取页面后续状态，
 * 同一次提交只改变它原先登记的那条记录，不会拿后来切入页的记录编号执行。
 */
type ActionSubmission = {
  moduleKey: string
  entryId: number
  action: string
}

/** 读取来源：用户发起的查询可以清掉旧错误；回执回刷必须保留本页错误。 */
type ReloadOrigin = 'query' | 'receipt'

/**
 * 每个工作台实例（如水质监测、营养盐监测）各持有一个会话。
 * 各模块的可用动作、失败文案和业务状态仍由 meta 与后端领域服务分别决定，
 * 会话只负责把提交和回执绑定到发起实例，不合并不同模块的动作含义。
 */
export function useWorkbenchSession(meta: ModuleMeta) {
  const rows = ref<EntryRow[]>([])
  const total = ref(0)
  const errorMessage = ref('')
  const filters = ref<Record<string, string>>({})
  const showCreate = ref(false)
  const creating = ref(false)
  const createValues = ref<Record<string, string>>({})

  /** 发起页销毁后置位：迟到的回执与回刷不再回写本实例，改由重开页的初次查询核对。 */
  let disposed = false
  /** 本实例的读取序号：并发读取只采纳最后一次的结果。 */
  let readNumber = 0

  function dispose() {
    disposed = true
  }
  if (getCurrentInstance()) {
    onBeforeUnmount(dispose)
  }

  /**
   * 读取本工作台的列表。
   * - origin='query'：用户在页面上发起的查询/重置/初次进入，清掉旧错误；
   * - origin='receipt'：提交落库后的回执回刷，只回写发起实例，保留本页错误。
   * 发起页已销毁时直接放弃这次读取，不再发请求也不回写。
   */
  async function reload(origin: ReloadOrigin = 'query') {
    if (disposed) return
    const current = ++readNumber
    if (origin === 'query') errorMessage.value = ''
    try {
      const payload = await listEntries(meta.key, filters.value)
      if (disposed || current !== readNumber) return
      rows.value = payload.items
      total.value = payload.total
    } catch (error) {
      if (!disposed && current === readNumber) {
        errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
      }
    }
  }

  function resetFilters() {
    filters.value = {}
    void reload('query')
  }

  function openCreate() {
    createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
    errorMessage.value = ''
    showCreate.value = true
  }

  /**
   * 登记：提交内容在发起时快照，回执只归属本工作台。
   * 被拒收时错误留在本页；发起页销毁后回执静默了结，不再回写。
   */
  async function submitCreate() {
    const submission = { moduleKey: meta.key, values: { ...createValues.value } }
    creating.value = true
    errorMessage.value = ''
    try {
      const result = await createEntry(submission.moduleKey, submission.values)
      if (!result.ok) throw new Error(result.message)
      if (disposed) return
      showCreate.value = false
      await reload('receipt')
    } catch (error) {
      if (!disposed) {
        errorMessage.value = error instanceof Error ? error.message : '登记失败'
      }
    } finally {
      creating.value = false
    }
  }

  /**
   * 业务动作：发起时快照模块、记录编号和动作，同一次提交只改变它原先登记的那条记录。
   * 回执迟到或发起页已销毁时，不回写别的工作台，也不拿后来切入页的记录编号执行；
   * 动作已落库的，重新打开本工作台后以初次查询的结果为准继续操作。
   */
  async function runAction(action: string, row: EntryRow) {
    const submission: ActionSubmission = {
      moduleKey: meta.key,
      entryId: Number(row.id),
      action,
    }
    errorMessage.value = ''
    try {
      const result = await postAction(submission.moduleKey, submission.entryId, submission.action)
      if (!result.ok) throw new Error(result.message)
      await reload('receipt')
    } catch (error) {
      if (!disposed) {
        errorMessage.value = error instanceof Error ? error.message : '操作失败'
      }
    }
  }

  return {
    rows,
    total,
    errorMessage,
    filters,
    showCreate,
    creating,
    createValues,
    reload,
    resetFilters,
    openCreate,
    submitCreate,
    runAction,
    dispose,
  }
}
