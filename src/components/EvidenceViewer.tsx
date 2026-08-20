"use client";

import { useState } from "react";
import { FileText, ImageIcon, ExternalLink, X } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|svg)(\?.*)?$/i;

export default function EvidenceViewer({ url }: { url: string }) {
  const [open, setOpen] = useState(false);
  const isImage = IMAGE_EXT.test(url);
  const isPdf = /\.pdf(\?.*)?$/i.test(url);

  const card = (
    <button
      onClick={() => setOpen(true)}
      className="group inline-flex items-center gap-1.5 text-[10px] text-accent hover:underline pressable"
      title={url}
    >
      {isImage ? <ImageIcon size={10} strokeWidth={1.5} /> : isPdf ? <FileText size={10} strokeWidth={1.5} /> : <ExternalLink size={10} strokeWidth={1.5} />}
      Evidence {isImage ? "image" : isPdf ? "PDF" : "link"}
    </button>
  );

  return (
    <>
      {card}

      <AnimatePresence>
        {open && (
          <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 sm:p-8">
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setOpen(false)} />
            <motion.div
              initial={{ scale: 0.95, opacity: 0, y: 12 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 12 }}
              className="relative w-full max-w-3xl bg-white rounded-2xl shadow-2xl overflow-hidden"
              role="dialog" aria-modal="true" aria-label="Evidence preview"
            >
              <div className="flex items-center justify-between px-5 py-3 border-b border-black/5 bg-[#F4F5F5]">
                <p className="text-xs font-medium text-[#55575c] truncate pr-4">Evidence — {url}</p>
                <div className="flex items-center gap-2 shrink-0">
                  <a href={url} target="_blank" rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-full border border-black/10 px-3 py-1 text-[10px] font-medium text-[#55575c] hover:bg-white transition">
                    <ExternalLink size={10} strokeWidth={1.5} /> Open original
                  </a>
                  <button onClick={() => setOpen(false)} className="p-1.5 text-[#8a8c91] hover:text-[#232427] transition" aria-label="Close preview">
                    <X size={16} strokeWidth={1.5} />
                  </button>
                </div>
              </div>
              <div className="max-h-[75vh] overflow-auto bg-black/5 flex items-center justify-center p-4">
                {isImage ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={url} alt="Evidence" className="max-w-full max-h-[70vh] rounded-xl shadow-lg object-contain" />
                ) : isPdf ? (
                  <iframe src={url} title="Evidence PDF" className="w-full h-[70vh] rounded-xl bg-white shadow-lg" />
                ) : (
                  <div className="text-center py-12">
                    <ExternalLink size={32} className="mx-auto mb-3 text-[#8a8c91]" strokeWidth={1.5} />
                    <p className="text-sm text-[#55575c] mb-4">This evidence is an external link.</p>
                    <a href={url} target="_blank" rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 rounded-full bg-[#171719] text-white px-6 py-2.5 text-xs font-medium shadow-lg">
                      <ExternalLink size={13} strokeWidth={1.5} /> Open evidence
                    </a>
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}