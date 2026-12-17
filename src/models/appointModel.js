//This model will store appointment details, time and status between doctor and patient.  

const mongoose = require("mongoose");
const generateCustomId = require("../utils/idGenerator"); // Make sure this path points to your idgenerator.js file


const appointmentSchema = new mongoose.Schema({
    // Changed to String to store your formatted ID (e.g., "APPOINTMENT")
    _id: {
        type: String
    },
    //user who booked appointment
    user_id: {
        type: String,
        ref: "User",
        required: true
    },
    //patient for whom the appointment is booked 
    patient_id: {
        type: String,
        ref: "Patient",
        required: true
    },
    doctor_id: {
        type: String,
        ref: "Doctor",
        required: true
    },
    appointment_date: {
        type: Date,
        required: true
    },
    appointment_time: {                //"10:00"  it must be written like this only**
        type: String,
        required: true
    },
    consult_mode: {
        type: String,
        enum: ["online", "offline"],
        default: "offline",
        required: true
    },
    disease: {
        type: String,
        required: true
    },
    symptoms: [
        {
            type: String,
            required: true
        }
    ],
    status: {
        type: String,
        enum: ["pending", "confirmed", "completed", "cancelled", "rejected", "expired"],
        default: "pending",
        required: true
    },
    payment_status: {
        type: String,
        enum: [
            "pending",
            "paid",
            "failed",
            "refunded",
            "partially_refunded"
        ],
        default: "pending",
        required: true
    },
    payment_method: {
        type: String,
        enum: ["cash", "upi", "net-banking", "card"],
        default: "upi",
        required: true
    },
    consultation_fee: {
        type: Number,
        required: true
    },
    prescription_added: {
        type: Boolean,
        default: false,
        required: true
    },
    notes: {
        type: String,
    },
    // who booked this appointment: 'user' or 'pharmacist'
    booker_role: {
        type: String,
        enum: ["user", "pharmacist"],
        default: "user"
    },
    // original fee before discount (used for pharmacist appointments or first-time coupons)
    original_fee: {
        type: Number,
        default: 0
    },
    coupon_code: {
        type: String,
        default: ""
    },
    discount_amount: {
        type: Number,
        default: 0
    },
    // true = doctor confirmed, waiting for pharmacist to pay to finalise
    awaiting_pharmacist_payment: {
        type: Boolean,
        default: false
    },
    cancelled_by: {
        type: String,
        enum: ["user", "doctor", "admin", "pharmacist"],
    },
    cancel_reason: {
        type: String,
    },
    refund_status: {
        type: String,
        enum: [
            "not_applicable",
            "pending",
            "refunded",
            "failed"
        ],
        default: "not_applicable"
    },

    //     Status	Meaning
    // not_applicable	No refund should be given
    // pending	Refund is waiting to be processed
    // refunded	Money has been successfully returned
    // failed	Refund attempt failed

    refund_percentage: {
        type: Number,
        default: 0,
        min: 0
    },

    refund_amount: {
        type: Number,
        default: 0,
        min: 0
    },
    cancelled_at: {
        type: Date
    },
    refund_processed_at: {
        type: Date
    },
    razorpay_payment_id: {
        type: String,
        default: null
    },
    razorpay_order_id: {
        type: String,
        default: null
    },
    razorpay_refund_id: {
        type: String,
        default: null
    },

    // ── Meeting Time Tracking ──────────────────────────────────────
    // Timestamp when the doctor clicks "Start Meeting"
    meet_time_start: {
        type: Date,
        default: null
    },
    // Timestamp when the doctor marks the appointment as "Completed"
    meet_time_end: {
        type: Date,
        default: null
    },
    // Calculated meeting duration in minutes (meet_time_end - meet_time_start)
    meet_time: {
        type: Number,
        default: null,
        min: 0
    },

    // ── Follow-up Appointment Details ──────────────────────────────────────
    assigned_follow_up_date: {
        type: Date,
        default: null
    },
    assigned_follow_up_time: {
        type: String,
        default: null
    },
    follow_up_date: {
        type: Date,
        default: null
    },
    follow_up_time: {
        type: String,
        default: null
    },
    follow_up_reason: {
        type: String,
        default: null
    },
    follow_up_status: {
        type: String,
        enum: ["none", "requested", "accepted", "rejected", "cancelled", "expired", "completed"],
        default: "none",
        required: true
    },
    follow_up_requested_at: {
        type: Date,
        default: null
    },
    follow_up_requested_by: {
        type: String,
        enum: ["user", "pharmacist", "doctor", null],
        default: null
    },
    follow_up_responded_at: {
        type: Date,
        default: null
    },
    follow_up_cancel_reason: {
        type: String,
        default: null
    },
    follow_up_cancelled_at: {
        type: Date,
        default: null
    },
    follow_up_cancelled_by: {
        type: String,
        enum: ["doctor", null],
        default: null
    },
    follow_up_expire_reason: {
        type: String,
        default: null
    },
    follow_up_expired_at: {
        type: Date,
        default: null
    },
    follow_up_completed_at: {
        type: Date,
        default: null
    },
    follow_up_doctor_joined: {
        type: Boolean,
        default: false
    },
    follow_up_doctor_joined_at: {
        type: Date,
        default: null
    },
    follow_up_patient_joined: {
        type: Boolean,
        default: false
    },
    follow_up_patient_joined_at: {
        type: Date,
        default: null
    },
    follow_up_patient_arrived: {
        type: Boolean,
        default: false
    },
    follow_up_patient_arrived_at: {
        type: Date,
        default: null
    },
    follow_up_meet_time_start: {
        type: Date,
        default: null
    },
    follow_up_meet_time_end: {
        type: Date,
        default: null
    },
    follow_up_meet_time: {
        type: Number,
        default: null,
        min: 0
    },
    follow_up_prescription_status: {
        type: String,
        enum: ["none", "pending", "skipped", "added"],
        default: "none"
    },
    follow_up_prescription_id: {
        type: String,
        ref: "Prescription",
        default: null
    }
}, {
    timestamps: true
});

appointmentSchema.pre("save", async function () {

    if (!this.isNew) return;

    try {

        this._id = await generateCustomId(
            "appointmentNums",
            "APPOINTMENT",
            "",
            3
        );

    } catch (error) {

        throw error;
    }
});

module.exports = mongoose.model("Appointment", appointmentSchema);