export const arReviewReasons: Record<string,string> = {
 missing_invoice_date:"Invoice date not supplied",
 partial_payment_history:"Partial-payment amounts or dates need confirmation",
 missing_paid_date:"Paid date not supplied",
 missing_return_date:"Return date not supplied; historical balance cannot be confirmed",
 invalid_return_timing:"Return date precedes the invoice or follows the recorded settlement; confirm adjustment history",
 missing_amount:"Invoice amount not supplied",
};
export const arReviewReason = (code:string) => arReviewReasons[code] ?? "Balance history needs review";
