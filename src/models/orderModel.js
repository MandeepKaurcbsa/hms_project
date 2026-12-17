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
    exchange_condition_accepted: { type: Boolean, default: false },
    exchange_requested_at: { type: Date, default: null }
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
        enum: ['pending', 'paid', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'cancelled'],
        default: 'paid'
    },
    tracking: {
        processing_at: { type: Date },
        shipped_at: { type: Date },
        out_for_delivery_at: { type: Date },
        delivered_at: { type: Date }
    },
    delivery_otp: { type: String, default: null },
    is_otp_verified: { type: Boolean, default: false },
    estimated_delivery_minutes: { type: Number, default: 30 },
    estimated_delivery_time: { type: Date, default: null },
    placed_at: { type: Date, default: Date.now }
}, { timestamps: true });

module.exports = mongoose.model('Order', orderSchema);
