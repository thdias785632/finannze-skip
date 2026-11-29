import React from 'react'
import { Mail, X } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

/**
 * Modal de contato com uma única opção: e-mail (mailto: para
 * contato@quitafy.com.br). A opção de WhatsApp foi removida a pedido do dono —
 * o suporte por WhatsApp continua existindo pelo fluxo de atendimentos.
 */
export const ContatoModal: React.FC<{
  open: boolean
  onOpenChange: (open: boolean) => void
}> = ({ open, onOpenChange }) => {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm rounded-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-black text-[#1F1438]">
            <Mail className="h-5 w-5 text-[#6639A6]" /> Fale com a gente
          </DialogTitle>
          <DialogDescription className="text-sm text-gray-500">
            Fale com o suporte do Quitafy por e-mail.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3 pt-2">
          <a
            href="mailto:contato@quitafy.com.br"
            className="flex items-center gap-3 rounded-2xl bg-[#6639A6] px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#522c8a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6639A6] focus-visible:ring-offset-2"
          >
            <Mail className="h-5 w-5 shrink-0" aria-hidden="true" />
            E-mail
          </a>

          <p className="text-center text-xs text-gray-500">
            E-mail para <span className="font-semibold">contato@quitafy.com.br</span>
          </p>
        </div>
      </DialogContent>
    </Dialog>
  )
}
