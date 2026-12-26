"use client";

import { useState } from "react";
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@smartduka/ui";
import { ReceiptData, downloadReceipt, generateReceiptText, shareViaWhatsApp, printReceipt } from "@/lib/receipt-generator";
import { defaultReceiptPaper, type ReceiptPaper } from "@/lib/retail-receipt";
import { ReceiptPaperSelect, RetailReceiptPreview } from "@/components/retail-receipt-preview";
import { MessageCircle, Printer, Download, Mail, Share2 } from "lucide-react";

interface ReceiptModalProps {
  isOpen: boolean;
  onClose: () => void;
  receipt: ReceiptData | null;
}

export function ReceiptModal({ isOpen, onClose, receipt }: ReceiptModalProps) {
  if (!receipt || !isOpen) return null;
  return <ReceiptActions key={receipt.orderNumber} receipt={receipt} onClose={onClose} />;
}

function ReceiptActions({ receipt, onClose }: { receipt: ReceiptData; onClose: () => void }) {
  const [paper, setPaper] = useState<ReceiptPaper>(() => defaultReceiptPaper(receipt.style));
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();
  const safeShare = { ...receipt, customerPhone: undefined, customerName: undefined, notes: undefined };
  const getText = () => generateReceiptText(safeShare, 42);

  async function share() {
    try {
      if (navigator.share) {
        await navigator.share({ title: `Receipt ${receipt.orderNumber}`, text: getText() });
      } else {
        await navigator.clipboard.writeText(getText());
        setMessage({ text: 'Receipt copied.' });
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        setMessage({ text: 'Could not share this receipt. Try Download text instead.', error: true });
      }
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[92dvh] w-[calc(100%_-_1rem)] max-w-lg flex-col gap-3 overflow-hidden rounded-xl p-3 sm:p-5">
        <DialogHeader className="pr-8 text-left">
          <DialogTitle>Receipt for Order #{receipt.orderNumber}</DialogTitle>
          <DialogDescription>Print, save as PDF, or share a copy.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <RetailReceiptPreview receipt={receipt} />
        </div>
        <ReceiptPaperSelect paper={paper} onChange={setPaper} />
        {message && <p role={message.error ? 'alert' : 'status'} className={`text-xs ${message.error ? 'text-destructive' : 'text-muted-foreground'}`}>{message.text}</p>}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Button className="min-h-11 gap-2" onClick={() => {
            setMessage(printReceipt(receipt, paper) ? undefined :
              { text: 'Print window could not open. Allow pop-ups for SmartDuka and try again.', error: true });
          }}><Printer className="size-4" /> Print / PDF</Button>
          <Button className="min-h-11 gap-2" variant="outline" onClick={() => shareViaWhatsApp(safeShare)}>
            <MessageCircle className="size-4" /> WhatsApp
          </Button>
          <Button className="min-h-11 gap-2" variant="outline" onClick={() => downloadReceipt(safeShare)}>
            <Download className="size-4" /> Download text
          </Button>
          <Button className="min-h-11 gap-2" variant="outline" onClick={() => {
            window.location.href = `mailto:?subject=${encodeURIComponent(`Receipt ${receipt.orderNumber}`)}&body=${encodeURIComponent(getText())}`;
          }}><Mail className="size-4" /> Email</Button>
          <Button className="min-h-11 gap-2" variant="outline" onClick={() => void share()}><Share2 className="size-4" /> Share</Button>
          <Button className="min-h-11" variant="secondary" onClick={onClose}>New sale</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
