import { describe, expect, it } from 'vitest'
import { createCheckSaver, saveAll } from './checks'
import type { DailyCheck, Dashboard } from './model'

const check = (participantId: string, qtDone: boolean): DailyCheck => ({ participantId, date: '2026-10-05', qtDone, exerciseDone: false, note: '', confirmed: true })

function setup() {
  let data: Dashboard = { participants: [], aliases: [], messages: [], catalog: [], checks: [{ ...check('a', false), selfQt: true }] }
  const calls: { check: DailyCheck; ok: () => void; fail: () => void }[] = []
  const saver = createCheckSaver(
    c => new Promise<void>((ok, fail) => { calls.push({ check: c, ok, fail: () => fail(new Error('network')) }) }),
    change => { data = change(data) },
  )
  const find = (id: string) => data.checks.find(c => c.participantId === id)
  return { saver, calls, find }
}
const tick = () => new Promise(r => setTimeout(r, 0))

describe('saveAll', () => {
  const checks = [check('a', true), check('b', true)]
  it('sends one bulk request', async () => {
    const sent: number[] = [], single: string[] = []
    await saveAll(checks, async c => { sent.push(c.length); return true }, async c => { single.push(c.participantId) })
    expect(sent).toEqual([2]); expect(single).toEqual([])
  })
  it('falls back to single saves on an older server and reports how many were saved', async () => {
    const single: string[] = []
    await saveAll(checks, async () => false, async c => { single.push(c.participantId) })
    expect(single).toEqual(['a', 'b'])
    await expect(saveAll(checks, async () => false, async c => { if (c.participantId === 'b') throw new Error('network') })).rejects.toThrow('2명 중 1명만 확정했습니다. network')
  })
  it('does not resend one by one when the bulk save fails', async () => {
    const single: string[] = []
    await expect(saveAll(checks, async () => { throw new Error('network') }, async c => { single.push(c.participantId) })).rejects.toThrow('2명 중 0명만')
    expect(single).toEqual([])
  })
})

describe('check saver', () => {
  it('changes only that record at once and keeps self checks', () => {
    const { saver, find } = setup()
    void saver.submit(find('a'), check('a', true))
    expect(find('a')).toMatchObject({ qtDone: true, selfQt: true })
  })
  it('rolls back only the failed record', async () => {
    const { saver, calls, find } = setup()
    const failed = saver.submit(find('a'), check('a', true)).catch(e => e.message)
    void saver.submit(undefined, check('b', true))
    await tick()
    calls[0].fail(); calls[1].ok()
    expect(await failed).toBe('network')
    expect(find('a')).toMatchObject({ qtDone: false, selfQt: true })
    expect(find('b')).toMatchObject({ qtDone: true })
  })
  it('removes a record that never reached the server', async () => {
    const { saver, calls, find } = setup()
    const failed = saver.submit(undefined, check('b', true)).catch(() => {})
    await tick(); calls[0].fail(); await failed
    expect(find('b')).toBeUndefined()
  })
  it('sends saves of one record in order and returns to the last saved value', async () => {
    const { saver, calls, find } = setup()
    void saver.submit(find('a'), check('a', true))
    const second = saver.submit(find('a'), check('a', false)).catch(() => {})
    await tick()
    expect(calls).toHaveLength(1)
    calls[0].ok(); await tick()
    expect(calls).toHaveLength(2)
    calls[1].fail(); await second
    expect(find('a')).toMatchObject({ qtDone: true })
  })
  it('idle waits for every pending save', async () => {
    const { saver, calls, find } = setup()
    void saver.submit(find('a'), check('a', true))
    let done = false
    const waiting = saver.idle().then(() => { done = true })
    await tick()
    expect(done).toBe(false)
    calls[0].ok(); await waiting
    expect(done).toBe(true)
  })
})
