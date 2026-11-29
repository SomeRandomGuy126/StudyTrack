import { type ReactNode, useEffect, useState } from 'react';
import { X } from 'lucide-react';

type ModalProps = {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
};

export function Modal({ open, onClose, title, children, size = 'md' }: ModalProps) {
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handler);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handler);
      document.body.style.overflow = '';
    };
  }, [open, onClose]);

  if (!open) return null;

  const sizeClass = {
    sm: 'max-w-md',
    md: 'max-w-lg',
    lg: 'max-w-2xl',
    xl: 'max-w-4xl',
  }[size];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 animate-fade-in">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className={`relative card w-full ${sizeClass} max-h-[90vh] overflow-hidden flex flex-col animate-scale-in`}>
        {title && (
          <div className="flex items-center justify-between px-6 py-4 border-b border-app">
            <h2 className="text-lg font-semibold text-primary">{title}</h2>
            <button onClick={onClose} className="btn-ghost btn !p-1.5">
              <X size={18} />
            </button>
          </div>
        )}
        <div className="overflow-y-auto px-6 py-4">{children}</div>
      </div>
    </div>
  );
}

type ConfirmDialogProps = {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  message: string;
  confirmLabel?: string;
};

export function ConfirmDialog({ open, onClose, onConfirm, title, message, confirmLabel = 'Confirm' }: ConfirmDialogProps) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) setError('');
    else setConfirming(false);
  }, [open]);

  const confirm = async () => {
    if (confirming) return;
    setConfirming(true);
    setError('');
    try {
      await onConfirm();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The action could not be completed. Please try again.');
    } finally {
      setConfirming(false);
    }
  };

  return (
    <Modal open={open} onClose={confirming ? () => {} : onClose} title={title} size="sm">
      <p className="text-secondary text-sm mb-6">{message}</p>
      {error && <p role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-500 mb-4">{error}</p>}
      <div className="flex gap-3 justify-end">
        <button onClick={onClose} disabled={confirming} className="btn btn-secondary disabled:opacity-50">Cancel</button>
        <button onClick={confirm} disabled={confirming} className="btn btn-danger disabled:opacity-50">
          {confirming ? 'Please wait…' : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
