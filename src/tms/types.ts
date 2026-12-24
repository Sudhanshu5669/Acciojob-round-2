export type Slot = "morning" | "afternoon" | "evening";

export interface Address {
  line1: string;
  landmark?: string;
  city: string;
  pincode: string;
}

export interface NdrEvent {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: string;
  courier_remark: string;
  attempt_no: number;
  attempted_at: string;
  payment_mode: string;
  cod_amount: number;
  customer: { name: string; phone: string; preferred_language: string | null };
  address: Address;
  items: { sku: string; name: string; qty: number }[];
  status?: "open" | "closed";
}

export interface Shipment {
  awb: string;
  status: string;
  next_attempt: { date: string; slot: Slot } | null;
  address: Address;
  payment_mode: string;
  payment_link: string | null;
  opted_out: boolean;
  timeline?: { at: string; event: string; detail: string }[];
}

export interface NdrPage {
  data: NdrEvent[];
  page: number;
  total: number;
  next_page: number | null;
}

export interface PincodeInfo {
  pincode: string;
  valid: boolean;
  serviceable: boolean;
}

/** Every change we can make in the TMS. */
export type TmsWrite =
  | { kind: "reattempt"; date: string; slot: Slot }
  | ({ kind: "address" } & Required<Address>)
  | { kind: "prepaid" }
  | { kind: "rto"; reason: string }
  | { kind: "opt_out" };
