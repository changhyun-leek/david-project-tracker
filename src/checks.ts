import type { DailyCheck, Dashboard } from './model'

// 한 사람의 하루 기록만 바꾼다. check가 없으면 그 기록을 뺀다.
export function applyCheck(data: Dashboard, participantId: string, date: string, check: DailyCheck | undefined): Dashboard {
  const others = data.checks.filter(c => !(c.participantId === participantId && c.date === date))
  return { ...data, checks: check ? [...others, check] : others }
}

// 한 번에 저장하고, 서버가 일괄 저장을 모르면 한 명씩 보낸다. 실패하면 몇 명까지 됐는지 알린다.
export async function saveAll(checks: DailyCheck[], bulk: (checks: DailyCheck[]) => Promise<boolean>, one: (check: DailyCheck) => Promise<unknown>): Promise<void> {
  let saved = 0
  try {
    for (let i = 0; i < checks.length; i += 100) {
      const part = checks.slice(i, i + 100)
      if (await bulk(part)) { saved += part.length; continue }
      for (const check of part) { await one(check); saved++ }
    }
  } catch (e) {
    throw new Error(`${checks.length}명 중 ${saved}명만 확정했습니다. ${e instanceof Error ? e.message : ''}`.trim())
  }
}

type Queue = { tail: Promise<unknown>; count: number; saved: DailyCheck | undefined }

// 화면을 먼저 바꾸고, 같은 사람·날짜의 저장은 누른 순서대로 하나씩 보낸다.
export function createCheckSaver(save: (check: DailyCheck) => Promise<unknown>, update: (change: (data: Dashboard) => Dashboard) => void) {
  const queues = new Map<string, Queue>()
  return {
    submit(previous: DailyCheck | undefined, next: DailyCheck): Promise<void> {
      const { participantId, date } = next
      const key = `${participantId}\u001f${date}`
      const queue = queues.get(key) ?? { tail: Promise.resolve(), count: 0, saved: previous }
      queues.set(key, queue)
      queue.count++
      update(data => applyCheck(data, participantId, date, { ...data.checks.find(c => c.participantId === participantId && c.date === date), ...next }))
      const result = queue.tail.then(async () => {
        try {
          await save(next)
          queue.saved = { ...queue.saved, ...next }
        } catch (error) {
          // 뒤에 기다리는 저장이 있으면 그 값이 카드 전체를 다시 보내므로 화면을 되돌리지 않는다.
          const saved = queue.saved
          if (queue.count === 1) update(data => applyCheck(data, participantId, date, saved))
          throw error
        } finally {
          if (--queue.count === 0) queues.delete(key)
        }
      })
      queue.tail = result.catch(() => {})
      return result
    },
    // 보내는 중인 저장이 모두 끝날 때까지 기다린다. 전체 재조회 전에 부른다.
    async idle(): Promise<void> {
      while (queues.size) await Promise.all([...queues.values()].map(queue => queue.tail))
    },
  }
}
