import React from 'react';
import { AlertTriangle, RotateCcw, FileText } from 'lucide-react';
import { getLastConfirmedBooking } from '../utils/razorpay';

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    console.error('UI ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      const saved = getLastConfirmedBooking(24 * 60 * 60 * 1000);
      return (
        <div className="min-h-screen bg-neutral-50 flex items-center justify-center p-4 text-black">
          <div className="bg-white w-full max-w-md rounded-3xl border-2 border-[#DC2626] p-6 sm:p-8 text-center space-y-4 shadow-md">
            <div className="w-12 h-12 rounded-2xl bg-red-50 border border-[#DC2626] flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6 text-[#DC2626]" />
            </div>
            <h1 className="text-xl font-extrabold text-black">
              Something went wrong
            </h1>
            <p className="text-sm font-medium text-neutral-700">
              Don&apos;t worry — your booking data is safe. Tap reload to continue.
            </p>
            {saved?.booking?.bookingId && (
              <div className="p-3 rounded-xl bg-green-50 border border-green-400 text-xs font-bold text-green-900 flex items-center justify-center gap-1.5">
                <FileText className="w-4 h-4 shrink-0" />
                <span>
                  Last Order ID: <strong className="font-mono">{saved.booking.bookingId}</strong>
                  {saved.booking.paymentId ? ` (${saved.booking.paymentStatus || 'Saved'})` : ''}
                </span>
              </div>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full min-h-[48px] px-4 py-2.5 rounded-xl bg-[#DC2626] hover:bg-red-700 text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Reload Page</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
