export const panel = "rounded-2xl border border-[#d6e4f3] bg-white shadow-[0_2px_4px_#23416806]";
export const workspace =
  "min-h-[calc(100dvh-5rem)] -mx-4 sm:-mx-6 lg:-mx-8 px-4 sm:px-6 lg:px-8 py-4 bg-[#E8F4FF] [--color-brand:#1E6FD9] [--color-teal:#00B3A7] text-[13px] text-ink space-y-4 [overflow-wrap:anywhere]";
export const field =
  "w-full min-w-0 bg-white border border-slate-300 text-[13px] rounded-lg px-3 py-2 font-normal focus:outline-2 focus:outline-blue-200 focus:border-brand";
export const button =
  "inline-flex items-center justify-center gap-1.5 px-3 py-2 text-[13px] font-semibold rounded-lg transition-colors disabled:opacity-50";
export const primary = button + " bg-[#1E6FD9] hover:bg-blue-800 text-white";
export const secondary =
  button + " border border-slate-200 bg-white text-slate-700 hover:text-brand hover:bg-blue-50";
export const tabStyle = (on: boolean) =>
  "flex items-center gap-1.5 font-semibold border-b-2 py-3 " +
  (on ? "border-brand text-brand" : "text-slate-600 border-transparent hover:text-brand");
