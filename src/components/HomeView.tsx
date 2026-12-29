import React from 'react';
import {
  CalendarPlus,
  CalendarCheck,
  ScanSearch,
  PackageCheck,
  ShieldCheck,
  ReceiptIndianRupee,
  ClipboardCheck,
  Video,
  KeyRound,
  ChevronRight,
  Wrench,
  Droplets,
  Disc,
  Zap,
  CircleDot,
  Bike,
  Users,
  CheckCircle2,
  ThumbsUp,
  Star,
  Award,
} from 'lucide-react';
import {
  BUSINESS_CONFIG,
  ServiceItem,
  ServicePackage,
  HOME_SERVICES,
} from '../config/siteConfig';
import { BrandLogo } from './BrandLogo';
import { CallIcon } from './CallIcon';

interface HomeViewProps {
  onNavigateTab: (tab: 'home' | 'book' | 'packages' | 'contact') => void;
  onSelectServiceForBooking: (service: ServiceItem) => void;
  onSelectPackageForBooking?: (pkg: ServicePackage) => void;
  onViewPackageChecklist?: (pkg: ServicePackage) => void;
  onApplySpecialOffer?: () => void;
}

const renderServiceIcon = (iconName: string) => {
  const props = {
    className:
      'w-5 h-5 text-white transition-transform duration-300 ease-in-out group-hover:scale-110 group-active:scale-110',
  };
  switch (iconName) {
    case 'CalendarCheck':
      return <CalendarCheck {...props} />;
    case 'ScanSearch':
      return <ScanSearch {...props} />;
    case 'PackageCheck':
      return <PackageCheck {...props} />;
    case 'ShieldCheck':
      return <ShieldCheck {...props} />;
    case 'ReceiptIndianRupee':
      return <ReceiptIndianRupee {...props} />;
    case 'ClipboardCheck':
      return <ClipboardCheck {...props} />;
    case 'Video':
      return <Video {...props} />;
    case 'KeyRound':
      return <KeyRound {...props} />;
    case 'Droplets':
      return <Droplets {...props} />;
    case 'Disc':
      return <Disc {...props} />;
    case 'Zap':
      return <Zap {...props} />;
    case 'CircleDot':
      return <CircleDot {...props} />;
    case 'Bike':
      return <Bike {...props} />;
    default:
      return <Wrench {...props} />;
  }
};

export const HomeView: React.FC<HomeViewProps> = ({
  onNavigateTab,
  onSelectServiceForBooking,
  onApplySpecialOffer,
}) => {
  return (
    <div className="py-6 sm:py-10 space-y-8 sm:space-y-12 pb-8 text-black w-full">
      {/* =========================================================================
          HERO BANNER SECTION
      ========================================================================= */}
      <section aria-labelledby="hero-heading" className="w-full space-y-3 sm:space-y-4">
        <h1 id="hero-heading" className="sr-only">
          SAHAJ CAPITAL AUTOMOBILE - Doorstep Bike Service in Ghaziabad &amp; Noida
        </h1>

        <button
          type="button"
          onClick={() => onNavigateTab('book')}
          aria-label="Book Doorstep Bike Service"
          className="block w-full p-0 border-0 overflow-hidden rounded-xl sm:rounded-2xl shadow-sm cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#DC2626] focus:ring-offset-2"
        >
          <img
            src={`${import.meta.env.BASE_URL}hero-banner.webp`}
            alt="SAHAJ CAPITAL AUTOMOBILE - Doorstep Bike Service"
            width={1600}
            height={900}
            loading="eager"
            fetchPriority="high"
            decoding="async"
            className="w-full h-auto object-cover object-center rounded-xl sm:rounded-2xl block"
          />
        </button>

        {/* Quick Action Buttons Below Banner (No Overlay on Image) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
          <button
            type="button"
            onClick={() => onNavigateTab('book')}
            className="w-full min-h-[44px] sm:min-h-[48px] px-5 py-3 rounded-xl bg-[#DC2626] hover:bg-red-700 text-white border border-red-800 font-extrabold text-sm sm:text-base flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-xs whitespace-nowrap"
          >
            <CalendarPlus className="w-5 h-5 text-white shrink-0" />
            <span>Book a Service</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('packages')}
            className="w-full min-h-[44px] sm:min-h-[48px] px-5 py-3 rounded-xl bg-white hover:bg-red-50 text-black border-2 border-neutral-400 hover:border-[#DC2626] font-extrabold text-sm sm:text-base flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Wrench className="w-4 h-4 text-[#DC2626] shrink-0" />
            <span>View Packages</span>
          </button>

          <a
            href={`tel:${BUSINESS_CONFIG.phoneRaw}`}
            className="w-full min-h-[44px] sm:min-h-[48px] px-5 py-3 rounded-xl bg-white hover:bg-red-50 text-black border-2 border-black font-extrabold text-sm sm:text-base flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
          >
            <CallIcon className="w-4 h-4 shrink-0" />
            <span>Call Now</span>
          </a>
        </div>
      </section>

      {/* =========================================================================
          BUSINESS HIGHLIGHTS (3 CARDS)
      ========================================================================= */}
      <section aria-labelledby="highlights-heading">
        <div className="sr-only" id="highlights-heading">
          Why Choose {BUSINESS_CONFIG.name}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6">
          {BUSINESS_CONFIG.highlights.map((item) => (
            <div
              key={item.id}
              className="bg-white rounded-2xl p-5 sm:p-6 border border-neutral-300 flex items-start gap-4 h-full"
            >
              {item.id === 'mechanics' ? (
                <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-white border border-red-200 flex items-center justify-center shrink-0 overflow-hidden p-1 shadow-xs">
                  <img
                    src={`${import.meta.env.BASE_URL}expert-mechanic.svg`}
                    alt="Expert Mechanics - Service High Quality"
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-contain"
                  />
                </div>
              ) : item.id === 'parts' ? (
                <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-white border border-red-200 flex items-center justify-center shrink-0 overflow-hidden p-1 shadow-xs">
                  <img
                    src={`${import.meta.env.BASE_URL}warranty-stamp.svg`}
                    alt="10 Days Service Warranty Stamp"
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-contain"
                  />
                </div>
              ) : (
                <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-white border border-red-200 flex items-center justify-center shrink-0 overflow-hidden p-1 shadow-xs">
                  <img
                    src={`${import.meta.env.BASE_URL}customer-support.svg`}
                    alt="Best Customer Support - 5 Star Service"
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-contain"
                  />
                </div>
              )}
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-black mb-1">
                  {item.title}
                </h2>
                <p className="text-xs sm:text-sm text-black font-medium leading-relaxed">
                  {item.description}
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* =========================================================================
          CUSTOMER TRUST STATISTICS
      ========================================================================= */}
      <section
        aria-label="Customer Trust Statistics"
        className="bg-white rounded-3xl border border-neutral-300 p-6 sm:p-8"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 pb-6 border-b border-neutral-200">
          <div>
            <p className="text-xs font-extrabold text-black mb-1 flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#DC2626] inline-block" />
              <span>PROVEN SERVICE RECORD</span>
            </p>
            <h2 className="text-xl sm:text-2xl font-extrabold text-black">
              Trusted by Daily Commuters &amp; Tourers Across the City
            </h2>
          </div>
          <BrandLogo variant="compact" />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6 pt-6">
          {BUSINESS_CONFIG.stats.map((stat) => (
            <div
              key={stat.label}
              className="group flex flex-col items-center text-center p-5 sm:p-6 rounded-2xl bg-neutral-50/80 border border-neutral-200 hover:border-[#DC2626] transition-colors h-full"
            >
              {/* Smooth Infinite Pure-CSS Animated Stat Icon Centered Above Stat */}
              {stat.label === 'Happy Customers' && (
                <div className="relative mb-3 flex items-center justify-center animate-icon-float">
                  <div className="w-14 h-14 rounded-2xl bg-blue-50 border-2 border-blue-200 flex items-center justify-center shadow-xs transition-transform duration-300 ease-in-out group-hover:scale-105 group-active:scale-105">
                    <Users className="w-7 h-7 text-blue-700" />
                  </div>
                  <div className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-amber-400 border-2 border-white flex items-center justify-center shadow-xs">
                    <CheckCircle2 className="w-3.5 h-3.5 text-amber-950" />
                  </div>
                </div>
              )}

              {stat.label === 'Customer Rating' && (
                <div className="mb-3 flex flex-col items-center gap-1.5">
                  <div className="w-14 h-14 rounded-2xl bg-amber-50 border-2 border-amber-300 flex items-center justify-center animate-icon-glow transition-transform duration-300 ease-in-out group-hover:scale-105 group-active:scale-105">
                    <ThumbsUp className="w-7 h-7 text-amber-600" />
                  </div>
                  <div className="flex items-center gap-0.5" aria-label="5 stars">
                    {[0, 1, 2, 3, 4].map((starIdx) => (
                      <Star
                        key={starIdx}
                        style={{ animationDelay: `${starIdx * 0.18}s` }}
                        className="w-3.5 h-3.5 text-amber-500 fill-amber-400 animate-star-twinkle"
                      />
                    ))}
                  </div>
                </div>
              )}

              {stat.label === 'Of Experience' && (
                <div className="relative mb-3 flex items-center justify-center animate-badge-scale">
                  <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-amber-50 via-yellow-50 to-amber-100 border-2 border-amber-400 flex items-center justify-center shadow-xs animate-badge-shine transition-transform duration-300 ease-in-out group-hover:scale-105 group-active:scale-105">
                    <Award className="w-7 h-7 text-amber-700 relative z-10" />
                  </div>
                  <div className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-amber-600 border-2 border-white flex items-center justify-center shadow-xs z-20">
                    <ShieldCheck className="w-3.5 h-3.5 text-white" />
                  </div>
                </div>
              )}

              <span className="text-2xl sm:text-3xl font-extrabold text-black tabular-nums tracking-tight">
                {stat.value}
              </span>
              <span className="text-sm sm:text-base font-extrabold text-black mt-1">
                {stat.label}
              </span>
              <span className="text-xs font-medium text-neutral-600 mt-0.5">
                {stat.context}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* =========================================================================
          2. SPECIALIZED AUTOMOBILE SERVICES
      ========================================================================= */}
      <section className="bg-white rounded-3xl border border-neutral-300 p-6 sm:p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-neutral-200">
          <div>
            <p className="text-xs font-extrabold text-black mb-1 flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#DC2626] inline-block" />
              <span>2. SPECIALIZED AUTOMOBILE SERVICES</span>
            </p>
            <h2 className="text-xl sm:text-2xl font-extrabold text-black">
              Our Core Automotive Capabilities
            </h2>
            <p className="text-xs sm:text-sm font-semibold text-neutral-600 mt-1">
              Stand-alone inspections, breakdown rescue, electricals &amp; mechanical overhauls
            </p>
          </div>
          <span className="text-xs font-bold text-neutral-500">
            {HOME_SERVICES.length} Services Listed
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
          {HOME_SERVICES.map((service, index) => (
            <div
              key={service.id}
              onClick={() => {
                if (onSelectServiceForBooking) {
                  onSelectServiceForBooking(service);
                }
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  if (onSelectServiceForBooking) {
                    onSelectServiceForBooking(service);
                  }
                }
              }}
              className="group bg-neutral-50/70 hover:bg-red-50/50 rounded-2xl p-4 sm:p-5 border border-neutral-300 hover:border-[#DC2626] transition-all flex flex-col justify-between cursor-pointer text-left h-full"
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-3.5">
                  <div
                    style={{ animationDelay: `${index * 0.28}s` }}
                    className="w-11 h-11 rounded-xl bg-[#DC2626] group-hover:bg-red-500 group-active:bg-red-500 border border-red-700 group-hover:border-red-400 flex items-center justify-center shrink-0 shadow-xs transition-all duration-300 ease-in-out group-hover:scale-105 group-active:scale-105 animate-service-idle"
                  >
                    {renderServiceIcon(service.iconName)}
                  </div>
                  <span className="text-xs font-mono font-extrabold text-black/60 tabular-nums">
                    0{index + 1}
                  </span>
                </div>

                <h3 className="text-sm sm:text-base font-extrabold text-black leading-snug">
                  {service.title}
                </h3>

                <p className="text-xs sm:text-sm text-black font-medium mt-1.5 leading-relaxed">
                  {service.shortDesc}
                </p>
              </div>

              <div className="mt-4 pt-3 border-t border-neutral-200/80 flex items-center justify-between text-xs font-extrabold text-black">
                <span>{service.duration}</span>
                <span className="inline-flex items-center gap-0.5 text-[#DC2626] group-hover:translate-x-0.5 transition-transform">
                  <span>Book Service</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>



      {/* =========================================================================
          BOTTOM CALL TO ACTION BANNER
      ========================================================================= */}
      <section className="bg-white rounded-3xl border-2 border-[#DC2626] p-6 sm:p-10 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="space-y-2 max-w-xl">
          <span className="px-3 py-1 rounded-full bg-red-100 text-[#DC2626] border border-[#DC2626] text-[11px] font-black uppercase tracking-wider inline-block">
            FAST DOORSTEP DISPATCH
          </span>
          <h2 className="text-2xl sm:text-3xl font-extrabold text-black leading-tight">
            Need Instant Bike Service at Your Home or Office?
          </h2>
          <p className="text-xs sm:text-sm text-neutral-700 font-medium">
            Book now in 60 seconds or speak directly with our service desk. No advance payment required!
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0 w-full md:w-auto">
          <button
            type="button"
            onClick={() => onNavigateTab('book')}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-[48px] px-6 py-3 rounded-xl bg-[#DC2626] hover:bg-red-700 text-white font-extrabold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer shadow-sm whitespace-nowrap"
          >
            <CalendarPlus className="w-4 h-4 text-white shrink-0" />
            <span>Book Doorstep Slot</span>
          </button>

          <a
            href={`tel:${BUSINESS_CONFIG.phoneRaw}`}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-[48px] px-5 py-3 rounded-xl bg-black hover:bg-neutral-800 text-white border border-neutral-800 font-extrabold text-sm flex items-center justify-center gap-2 transition-all whitespace-nowrap"
          >
            <CallIcon className="w-4 h-4 shrink-0" />
            <span>Call Now</span>
          </a>
        </div>
      </section>
    </div>
  );
};
