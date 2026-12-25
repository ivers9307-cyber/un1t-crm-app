'use client'
// Names a unit the vendor found before it is added here.
import { useState } from 'react'
import { Button, Modal } from '@/components/ui'
import { Box, TOUCH } from './parts'

export default function AcDeviceNameDialog({ defaultName, onAdd, onClose }) {
  const [name, setName] = useState(defaultName || '')
  const add = () => { if (name.trim()) onAdd(name.trim()) }
  return (
    <Modal
      open
      onClose={onClose}
      title="Add this unit"
      footer={(
        <div className="flex justify-end gap-2">
          <Button variant="secondary" className={TOUCH} onClick={onClose}>Cancel</Button>
          <Button className={TOUCH} disabled={!name.trim()} onClick={add}>Add unit</Button>
        </div>
      )}
    >
      <Box
        label="CRM label for this device?"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }}
      />
    </Modal>
  )
}
