import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToString } from 'react-dom/server'
import ErrorBoundary from '../src/renderer/src/components/ErrorBoundary'

// React does not support error boundaries during server rendering, so we drive
// the boundary's own state machine instead of throwing from a child.
function withError(err: Error): React.ReactElement {
  const inst = new ErrorBoundary({ children: null })
  ;(inst as any).state = { error: err }
  return inst.render() as React.ReactElement
}

test('children render normally when nothing throws', () => {
  const inst = new ErrorBoundary({ children: React.createElement('div', null, 'isi normal') })
  const html = renderToString(inst.render() as React.ReactElement)
  assert.match(html, /isi normal/)
})

test('an error state shows the recovery screen instead of a blank window', () => {
  const html = renderToString(withError(new Error('boom dari profil lama')))
  assert.match(html, /Ada error di antarmuka/)
  assert.match(html, /Reset profil/)
  assert.match(html, /boom dari profil lama/)
})

test('getDerivedStateFromError stores the error', () => {
  const state = ErrorBoundary.getDerivedStateFromError(new Error('x'))
  assert.equal((state.error as Error).message, 'x')
})
