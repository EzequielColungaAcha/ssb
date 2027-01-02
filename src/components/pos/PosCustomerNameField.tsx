import { useEffect, useState } from 'react';
import { User } from 'lucide-react';
import { capitalizeCustomerName } from '../../lib/posOrderFields';

export function PosCustomerNameField({
  resetToken,
  onDraftChange,
}: {
  resetToken: number;
  onDraftChange: (value: string) => void;
}) {
  const [value, setValue] = useState('');

  useEffect(() => {
    setValue('');
    onDraftChange('');
  }, [resetToken, onDraftChange]);

  return (
    <div className='mb-4'>
      <label
        className='flex items-center gap-2 text-sm mb-2'
        style={{ color: 'var(--color-text)' }}
      >
        <User size={16} />
        <span>Nombre del cliente (opcional)</span>
      </label>
      <input
        type='text'
        value={value}
        onChange={(event) => {
          const next = capitalizeCustomerName(event.target.value);
          setValue(next);
          onDraftChange(next);
        }}
        placeholder='Ej: Juan'
        className='w-full px-3 py-2 rounded-lg border focus:outline-none focus:ring-2'
        style={{
          backgroundColor: 'var(--color-background)',
          borderColor: 'var(--color-background-accent)',
          color: 'var(--color-text)',
        }}
      />
    </div>
  );
}
