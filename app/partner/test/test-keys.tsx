'use client'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { CopyButton } from '@/components/copy-button'
export const TestKeys = ({
  issue,
}: {
  issue: (reset: boolean) => Promise<string>
}) => {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const generate = async (reset: boolean) => {
    if (
      !confirm(
        reset
          ? 'Delete all test data, including webhook settings, and replace the test key?'
          : 'Replace any existing test key?',
      )
    )
      return
    setBusy(true)
    setFailed(false)
    try {
      setKey(await issue(reset))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="space-y-3 rounded-lg border-2 bg-card p-5">
      <h2 className="text-xl font-black">Test workspace</h2>
      <p>100 test pulses · 30 days · No charges</p>
      <div className="flex flex-wrap gap-3">
        <Button disabled={busy} onClick={() => generate(false)}>
          Generate test key
        </Button>
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => generate(true)}
        >
          Reset workspace
        </Button>
      </div>
      {key && (
        <div className="space-y-2">
          <p>Save this server key now. It’s shown once.</p>
          <code className="block break-all">{key}</code>
          <CopyButton text={key} label="Copy test key" />
        </div>
      )}
      {failed && <p role="alert">Could not create a key. Try again.</p>}
    </section>
  )
}
