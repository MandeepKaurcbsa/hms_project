const mongoose = require('mongoose');

const deliveryBoySchema = new mongoose.Schema({
    first_name: { type: String, required: true, trim: true },
    last_name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, required: true },
    phone: { type: String, required: true, trim: true },
    vehicle_number: { type: String, required: true, trim: true },
    status: { type: String, enum: ['available', 'busy', 'offline'], default: 'offline' },
    approval_status: {
        type: String,
        enum: ['pending', 'approved', 'rejected'],
        default: 'pending'
    },
    rejection_reason: { type: String, default: '' },
    approved_at: { type: Date, default: null },
    profile_img: { type: String, default: '' }
}, { timestamps: true });

module.exports = mongoose.model('DeliveryBoy', deliveryBoySchema);
