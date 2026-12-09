/**
 * Who may call a backend action is the backend's to say, in rsc-host.json's
 * `standings`: guarded or public. A manifest without one is from before the
 * rule, and its actions are not built rather than assumed safe.
 */
import { describe, expect, test } from 'bun:test'
import { hostStandings } from '../../src/vite'

const actions = { orders: { create: 'Orders.create', delete: 'Orders.delete' }, contact: { send: 'Contact.send' } }

describe('hostStandings', () => {
  test('reads one standing per action', () => {
    expect(
      hostStandings(actions, { 'Orders.create': 'guarded', 'Orders.delete': 'guarded', 'Contact.send': 'public' }),
    ).toEqual({ 'Contact.send': 'public', 'Orders.create': 'guarded', 'Orders.delete': 'guarded' })
  })

  test('a manifest with no actions needs none', () => {
    expect(hostStandings({}, undefined)).toEqual({})
  })

  test('refuses an action the backend did not declare, naming each', () => {
    expect(() => hostStandings(actions, { 'Orders.create': 'guarded' })).toThrow(
      'no standing for Contact.send, Orders.delete',
    )
    expect(() => hostStandings(actions, undefined)).toThrow('Update rsc-kit/laravel or rsc-kit/go')
  })

  test('refuses a standing that is neither', () => {
    expect(() =>
      hostStandings(actions, { 'Orders.create': 'open', 'Orders.delete': 'guarded', 'Contact.send': 'public' }),
    ).toThrow('a standing is "guarded" or "public"')
    expect(() => hostStandings(actions, ['Orders.create'])).toThrow('"standings" must be an object')
  })
})
