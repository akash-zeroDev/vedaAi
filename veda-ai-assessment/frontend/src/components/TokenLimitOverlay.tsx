import React from 'react';
import Link from 'next/link';
import { Lock } from 'lucide-react';

export default function TokenLimitOverlay() {
  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-white/40 backdrop-blur-md pointer-events-auto" />
      <div className="relative z-10 bg-[#fdfdfb] border border-[#c6cdd2] p-8 max-w-md w-full shadow-[4px_4px_0_#181b1c] text-center">
        <div className="w-14 h-14 bg-[#fff3ef] border border-[#cb221c]/30 flex items-center justify-center mx-auto mb-5 text-[#cb221c]">
          <Lock size={24} />
        </div>
        <h2 className="text-2xl font-bold text-[#181b1c] mb-3 tracking-tight">Token Limit Reached</h2>
        <p className="text-[#51575a] mb-7 leading-relaxed text-sm">
          You have reached your free generation allocation for now. You can still browse, open, and print your saved papers from the Writing Desk.
        </p>
        <Link
          href="/"
          className="inline-flex items-center justify-center w-full py-3 px-6 bg-[#cb221c] hover:bg-[#b61d18] text-white font-bold text-sm border border-[#cb221c] shadow-[3px_3px_0_#181b1c] transition-all pointer-events-auto"
        >
          Back to Writing Desk
        </Link>
      </div>
    </div>
  );
}
