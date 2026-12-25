const mongoose = require('mongoose');

const orderItemSchema = new mongoose.Schema({
    medicine_id: { type: String, required: true },
    medicine_name: { type: String, required: true },
    medicine_image: { type: String, default: '' },
    quantity: { type: Number, required: true },
    price: { type: Number, required: true },
    subtotal: { type: Number, required: true },
    expiry_date: { type: Date, default: null },
    strength: { type: String, default: '' },
    unit: { type: String, default: '' },
    category: { type: String, default: '' },
    manufacturer: { type: String, default: '' },
    rating: { type: Number, min: 1, max: 5, default: null },
    review_comment: { type: String, default: '' },
    reviewed_at: { type: Date, default: null },
    delivery_rating: { type: Number, min: 1, max: 5, default: null },
    delivery_experience: { type: String, enum: ['', 'Very Bad', 'Bad', 'Good', 'Great', 'Excellent'], default: '' },
    delivery_rated_at: { type: Date, default: null },
    exchange_status: { type: String, enum: ['none', 'requested', 'approved', 'rejected', 'completed'], default: 'none' },
    exchange_type: { type: String, enum: ['', 'exchange', 'return'], default: '' },
    exchange_reason: { type: String, default: '' },
    exchange_rejection_reason: { type: String, default: '' },
    exchange_condition_accepted: { type: Boolean, default: false },
    exchange_requested_at: { type: Date, default: null },
    exchange_stage: {
        type: String,
        enum: [
            'none',
            'requested',
            'pickup_photo_sent',
            'approved_by_pharmacist',
            'new_medicine_approved',
            'rejected_by_pharmacist',
            'pickup_completed',
            'exchange_delivered',
            'return_picked_up',
            'upi_refund_initiated',
            'completed'
        ],
        default: 'none'
    },
    exchange_stock_reserved: { type: Boolean, default: false },
    exchange_restocked: { type: Boolean, default: false },
    exchange_customer_upi: { type: String, default: '' },
    exchange_refund_amount: { type: Number, default: 0 },
    exchange_refund_status: { type: String, enum: ['', 'pending', 'completed'], default: '' },
    exchange_user_photo: { type: String, default: '' },
    exchange_pickup_photo: { type: String, default: '' },
    exchange_delivered_photo: { type: String, default: '' },
    exchange_photo_sent_to: { type: String, enum: ['', 'pharmacist', 'delivery_team', 'both'], default: '' },
    exchange_stage_timestamps: {
        approved_at: { type: Date, default: null },
        rejected_at: { type: Date, default: null },
        pickup_at: { type: Date, default: null },
        delivered_at: { type: Date, default: null },
        refunded_at: { type: Date, default: null }
    }
}, { _id: false });

const orderSchema = new mongoose.Schema({
    user_id: { type: String, required: true, ref: 'User' },
    delivery_boy_id: { type: String, ref: 'DeliveryBoy', default: null },
    razorpay_order_id: { type: String, required: true },
    razorpay_payment_id: { type: String, required: true },
    items: [orderItemSchema],
    total_items: { type: Number, required: true },
    total_quantity: { type: Number, required: true },
    coupon_code: { type: String, default: '' },
    discount_amount: { type: Number, default: 0 },
    original_grand_total: { type: Number, default: 0 },
    grand_total: { type: Number, required: true },
    delivery_address: {
        street: { type: String, default: '' },
        city: { type: String, default: '' },
        state: { type: String, default: '' },
        zip_code: { type: String, default: '' },
        phone: { type: String, default: '' },
        recipient_name: { type: String, default: '' }
    },
    payment_mode: {
        type: String,
        enum: ['COD', 'UPI', 'CARD', 'ONLINE'],
        default: 'UPI'
    },
    payment_status: {
        type: String,
        enum: ['pending', 'paid', 'failed'],
        default: 'paid'
    },
    status: {
        type: String,
        enum: ['pending', 'paid', 'packed', 'processing', 'shipped', 'in_transit', 'out_for_delivery', 'delivered', 'cancelled'],
        default: 'paid'
    },
    tracking: {
        packed_at: { type: Date },
        packed_by: { type: String, default: '' },
        processing_at: { type: Date },
        shipped_at: { type: Date },
        shipped_place: { type: String, default: '' },
        in_transit_at: { type: Date },
        in_transit_place: { type: String, default: '' },
        transit_history: [{
            _id: false,
            stage: { type: String, default: 'in_transit' },
            place: { type: String, default: '' },
            timestamp: { type: Date, default: Date.now }
        }],
        out_for_delivery_at: { type: Date },
        out_for_delivery_place: { type: String, default: '' },
        delivered_at: { type: Date }
    },
    delivery_otp: { type: String, default: null },
    is_otp_verified: { type: Boolean, default: false },
    stock_deducted: { type: Boolean, default: false },
    estimated_delivery_minutes: { type: Number, default: 30 },
    estimated_delivery_time: { type: Date, default: null },
    placed_at: { type: Date, default: Date.now }
}, { timestamps: true });

module.exports = mongoose.model('Order', orderSchema);
