import { expect, it, vi } from 'vitest'
import { readHistory, trimHistory, type HistoryEntry } from './backupHistory'

const parserLoaded = vi.hoisted(() => vi.fn())
vi.mock('./backup', async (importOriginal) => {
  parserLoaded()
  return importOriginal()
})

it('defers the parser until reading a recovery point and rejects invalid stored backups', async () => {
  function success<T>(result: T) {
    const request = { result, onsuccess: () => {} }
    queueMicrotask(() => request.onsuccess())
    return request
  }
  const close = vi.fn()
  const store = { get: () => success({ content: '{}' }) }
  const db = { close, transaction: () => ({ objectStore: () => store }) }
  vi.stubGlobal('indexedDB', { open: () => success(db) })
  try {
    expect(parserLoaded).not.toHaveBeenCalled()
    await expect(readHistory('broken')).rejects.toThrow('这不是受支持的 Inftab 备份文件。')
    expect(parserLoaded).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('retains newest snapshots within count and byte budgets', () => {
  const rows: HistoryEntry[] = Array.from({length: 10},(_,index)=>({ id:String(index),createdAt:index,reason:'daily',bytes:4*1024*1024,shortcuts:1,content:'' }))
  expect(trimHistory(rows).map(item=>item.id)).toEqual(['9','8','7','6','5','4'])
  expect(trimHistory(rows.map(item=>({...item,bytes:1}))).map(item=>item.id)).toEqual(['9','8','7','6','5','4','3'])
})


it('uses remaining entry slots when a larger snapshot does not fit the remaining byte budget', () => {
  const rows: HistoryEntry[] = [8,8,7,8,1].map((size,index)=>({id:String(index),createdAt:10-index,reason:'manual',bytes:size*1024*1024,shortcuts:1,content:''}))
  expect(trimHistory(rows).map(item=>item.id)).toEqual(['0','1','2','4'])
})
