const Razorpay = require('razorpay');
const crypto = require('crypto');
const Cart = require('../models/cartModel');
const Medicine = require('../models/medicineModel');
const Order = require('../models/orderModel');
const DeliveryBoy = require('../models/deliveryBoyModel');
const Appointment = require('../models/appointModel');
const User = require('../models/userModel');
const Doctor = require('../models/doctorModel');
const cloudinary = require('../config/cloudinary');
const { findOrderItemIndex, enrichOrdersForUser } = require('../services/orderEnrichmentService');
const {
    WELCOME_COUPON_CODE,
    calculate10PercentDiscount,
    getUserCouponEligibility,
    getUserCouponsDetails,
    resolveOrderCoupon,
    consumeOrderCoupon
} = require('../services/couponService');
const reviewController = require('./reviewController');
const {
    sendAppointmentPaymentSuccessEmail,
    sendDoctorPaymentReceivedEmail,
    sendAppointmentRefundEmail
} = require('../services/emailService');

const razorpayInstance = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_SECRET
});

// Pick an approved delivery partner cleanly (preferring available, then least active load)
async function pickApprovedDeliveryBoy() {
    const approvedPartners = await DeliveryBoy.find({
        approval_status: 'approved',
        status: { $ne: 'offline' }
    });
    if (!approvedPartners.length) return null;

    const available = approvedPartners.find((p) => p.status === 'available');
    if (available) return available;

    const activeCounts = await Order.aggregate([
        {
            $match: {
                delivery_boy_id: { $in: approvedPartners.map((p) => p._id) },
                status: { $nin: ['delivered', 'cancelled'] }
            }
        },
        { $group: { _id: '$delivery_boy_id', count: { $sum: 1 } } }
    ]);
    const countMap = new Map(activeCounts.map((c) => [String(c._id), c.count]));
    approvedPartners.sort((a, b) => (countMap.get(String(a._id)) || 0) - (countMap.get(String(b._id)) || 0));
    return approvedPartners[0] || null;
}

exports.getCouponEligibility = async (req, res) => {
    try {
        const eligibility = await getUserCouponEligibility(req.user.id);
        res.status(200).json({ success: true, ...eligibility });
    } catch (error) {
        console.error('Error checking coupon eligibility:', error);
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

exports.getMyCoupons = async (req, res) => {
    try {
        const coupons = await getUserCouponsDetails(req.user.id);
        res.status(200).json({ success: true, coupons });
    } catch (error) {
        console.error('Error fetching coupons:', error);
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

// Validate & atomically deduct stock when an order is placed (with rollback on partial failure)
async function reserveAndDeductOrderStock(orderItems = []) {
    const deducted = [];
    for (const item of orderItems) {
        const qty = Number(item.quantity || 1);
        if (!item.medicine_id || qty <= 0) continue;

        const med = await Medicine.findById(item.medicine_id).select('medicine_name stock_available').lean();
        if (!med) {
            throw Object.assign(new Error(`Medicine "${item.medicine_name || item.medicine_id}" is no longer available`), { statusCode: 400 });
        }
        if (Number(med.stock_available || 0) < qty) {
            throw Object.assign(
                new Error(`Insufficient stock for ${med.medicine_name}: only ${med.stock_available} left, requested ${qty}`),
                { statusCode: 400 }
            );
        }

        const updated = await Medicine.findOneAndUpdate(
            { _id: item.medicine_id, stock_available: { $gte: qty } },
            { $inc: { stock_available: -qty } },
            { returnDocument: 'after' }
        );

        if (!updated) {
            for (const prev of deducted) {
                await Medicine.findByIdAndUpdate(prev.medicine_id, { $inc: { stock_available: prev.qty } });
            }
            throw Object.assign(
                new Error(`Insufficient stock for ${med.medicine_name}: stock changed while placing order`),
                { statusCode: 409 }
            );
        }
        deducted.push({ medicine_id: item.medicine_id, qty });
    }
    return true;
}

async function restoreOrderStock(order) {
    if (!order || !order.stock_deducted) return;
    for (const item of order.items || []) {
        const qty = Number(item.quantity || 1);
        if (!item.medicine_id || qty <= 0) continue;
        await Medicine.findByIdAndUpdate(item.medicine_id, { $inc: { stock_available: qty } });
    }
    order.stock_deducted = false;
}

exports.createOrder = async (req, res) => {
    try {
        const { amount, appointment_id, apply_coupon, coupon_code, coupon_codes } = req.body;
        const wantsCoupon = apply_coupon === true || String(coupon_code || '').trim().toUpperCase() === WELCOME_COUPON_CODE;
        let payableAmount = Number(amount || 0);

        if (appointment_id) {
            const appointment = await Appointment.findById(appointment_id);
            if (!appointment) {
                return res.status(404).json({ success: false, message: 'Appointment not found' });
            }
            payableAmount = Number(appointment.consultation_fee || 0);
            if (wantsCoupon && !appointment.coupon_code) {
                const user = await User.findById(req.user.id).select('first_appointment_coupon_used').lean();
                const otherAppts = await Appointment.countDocuments({
                    user_id: String(req.user.id),
                    _id: { $ne: appointment._id },
                    status: { $nin: ['cancelled', 'rejected'] }
                });
                if (!user?.first_appointment_coupon_used && otherAppts === 0) {
                    payableAmount = calculate10PercentDiscount(appointment.consultation_fee).finalAmount;
                } else {
                    return res.status(400).json({ success: false, message: '10% welcome coupon is valid only on your first appointment' });
                }
            }
        } else if (apply_coupon === true || coupon_code || req.user?.id) {
        } else if (apply_coupon === true || coupon_code || (Array.isArray(coupon_codes) && coupon_codes.length > 0)) {
            const cart = await Cart.findOne({ user_id: req.user.id });
            if (cart && cart.items.length > 0) {
                let itemsSubtotal = 0;
                for (const cartItem of cart.items) {
                    const medicine = await Medicine.findById(cartItem.medicine_id);
                    if (!medicine || Number(medicine.stock_available || 0) < Number(cartItem.quantity || 1)) {
                        return res.status(400).json({
                            success: false,
                            message: medicine
                                ? `Insufficient stock for ${medicine.medicine_name}: only ${medicine.stock_available} left`
                                : 'One or more medicines in your cart are unavailable'
                        });
                    }
                    const price = medicine ? medicine.price : cartItem.price_at_added;
                    itemsSubtotal += price * cartItem.quantity;
                }
                if (apply_coupon === true || coupon_code) {
                    const resolved = await resolveOrderCoupon(req.user.id, itemsSubtotal, apply_coupon, coupon_code);
                    if (resolved.applied) {
                        payableAmount = Number((itemsSubtotal + 9 - resolved.discountAmount).toFixed(2));
                    }
                const resolved = await resolveOrderCoupon(req.user.id, itemsSubtotal, apply_coupon, coupon_code, coupon_codes);
                if (resolved.applied) {
                    payableAmount = Number((itemsSubtotal + 9 - resolved.discountAmount).toFixed(2));
                }
            }
        }

        if (!payableAmount || payableAmount <= 0) {
            return res.status(400).json({ success: false, message: 'Amount is required' });
        }
        const options = {
            amount: Math.round(payableAmount * 100), // paise
            currency: 'INR',
            receipt: 'receipt_order_' + Date.now()
        };
        const order = await razorpayInstance.orders.create(options);
        if (!order) {
            return res.status(500).json({ success: false, message: 'Failed to create order' });
        }
        res.status(200).json({ success: true, order, payableAmount });
    } catch (error) {
        console.error('Error creating order:', error);
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

exports.verifyPayment = async (req, res) => {
    try {
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature, delivery_address, apply_coupon, coupon_code, coupon_codes } = req.body;

        const sign = razorpay_order_id + '|' + razorpay_payment_id;
        const expectedSign = crypto
            .createHmac('sha256', process.env.RAZORPAY_SECRET)
            .update(sign.toString())
            .digest('hex');

        if (razorpay_signature !== expectedSign) {
            return res.status(400).json({ success: false, message: 'Invalid signature sent!' });
        }

        const user_id = req.user.id;

        // Fetch the user's cart with medicine details
        const cart = await Cart.findOne({ user_id });
        if (!cart || cart.items.length === 0) {
            return res.status(400).json({ success: false, message: 'Cart is empty or not found' });
        }

        // Build order items from cart
        const orderItems = [];
        let grand_total = 0;
        let total_quantity = 0;

        for (const cartItem of cart.items) {
            const medicine = await Medicine.findById(cartItem.medicine_id);
            const price = medicine ? medicine.price : cartItem.price_at_added;
            const name = medicine ? medicine.medicine_name : 'Unknown';
            const image = medicine ? medicine.medicine_image : '';
            const subtotal = price * cartItem.quantity;

            orderItems.push({
                medicine_id: cartItem.medicine_id,
                medicine_name: name,
                medicine_image: image,
                quantity: cartItem.quantity,
                price,
                subtotal,
                expiry_date: medicine ? medicine.expiry_date : null,
                strength: medicine ? medicine.strength : '',
                unit: medicine ? medicine.unit : '',
                category: medicine ? medicine.category : '',
                manufacturer: medicine ? medicine.manufacturer : ''
            });

            grand_total += subtotal;
            total_quantity += cartItem.quantity;
        }

        // Orders enter Available Pickups (delivery_boy_id: null) so a Delivery Partner accepts the pickup directly
        const orderingUser = await User.findById(user_id).select('first_name last_name phone').lean();
        const enrichedAddress = {
            ...(delivery_address || {}),
            phone: (delivery_address && delivery_address.phone) || (orderingUser ? orderingUser.phone || '' : ''),
            recipient_name: (delivery_address && delivery_address.recipient_name) || (orderingUser ? `${orderingUser.first_name || ''} ${orderingUser.last_name || ''}`.trim() : '')
        };

        // Apply 10% eligible coupon (WELCOME10, REF10, or REFER5GET10) if requested
        const originalGrandTotal = Number((grand_total + 9).toFixed(2));
        let appliedCouponCode = '';
        let discountAmount = 0;
        let finalGrandTotal = originalGrandTotal;

        try {
            const resolved = await resolveOrderCoupon(user_id, grand_total, apply_coupon, coupon_code, coupon_codes);
            if (resolved.applied) {
                appliedCouponCode = resolved.couponCode;
                discountAmount = resolved.discountAmount;
                finalGrandTotal = Number((originalGrandTotal - discountAmount).toFixed(2));
            }
        } catch (couponErr) {
            return res.status(400).json({ success: false, message: couponErr.message });
        }

        try {
            await reserveAndDeductOrderStock(orderItems);
        } catch (stockErr) {
            return res.status(stockErr.statusCode || 400).json({ success: false, message: stockErr.message });
        }

        const newOrder = new Order({
            user_id,
            delivery_boy_id: null,
            razorpay_order_id,
            razorpay_payment_id,
            payment_mode: 'UPI',
            payment_status: 'paid',
            stock_deducted: true,
            items: orderItems,
            total_items: orderItems.length,
            total_quantity,
            coupon_code: appliedCouponCode,
            discount_amount: discountAmount,
            original_grand_total: originalGrandTotal,
            grand_total: finalGrandTotal,
            status: 'paid',
            delivery_address: enrichedAddress
        });
        await newOrder.save();

        if (appliedCouponCode) {
            await consumeOrderCoupon(user_id, appliedCouponCode);
        }

        // Clear the user's cart
        cart.items = [];
        await cart.save();

        res.status(200).json({ success: true, message: 'Payment verified and order placed successfully', order: newOrder });
    } catch (error) {
        console.error('Error verifying payment:', error);
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

exports.placeCodOrder = async (req, res) => {
    try {
        const { delivery_address, apply_coupon, coupon_code, coupon_codes } = req.body;
        const user_id = req.user.id;

        const cart = await Cart.findOne({ user_id });
        if (!cart || cart.items.length === 0) {
            return res.status(400).json({ success: false, message: 'Cart is empty or not found' });
        }

        const orderItems = [];
        let grand_total = 0;
        let total_quantity = 0;

        for (const cartItem of cart.items) {
            const medicine = await Medicine.findById(cartItem.medicine_id);
            const price = medicine ? medicine.price : cartItem.price_at_added;
            const name = medicine ? medicine.medicine_name : 'Unknown';
            const image = medicine ? medicine.medicine_image : '';
            const subtotal = price * cartItem.quantity;

            orderItems.push({
                medicine_id: cartItem.medicine_id,
                medicine_name: name,
                medicine_image: image,
                quantity: cartItem.quantity,
                price,
                subtotal,
                expiry_date: medicine ? medicine.expiry_date : null,
                strength: medicine ? medicine.strength : '',
                unit: medicine ? medicine.unit : '',
                category: medicine ? medicine.category : '',
                manufacturer: medicine ? medicine.manufacturer : ''
            });

            grand_total += subtotal;
            total_quantity += cartItem.quantity;
        }

        // Orders enter Available Pickups (delivery_boy_id: null) so a Delivery Partner accepts the pickup directly
        const orderingUser = await User.findById(user_id).select('first_name last_name phone').lean();
        const enrichedAddress = {
            ...(delivery_address || {}),
            phone: (delivery_address && delivery_address.phone) || (orderingUser ? orderingUser.phone || '' : ''),
            recipient_name: (delivery_address && delivery_address.recipient_name) || (orderingUser ? `${orderingUser.first_name || ''} ${orderingUser.last_name || ''}`.trim() : '')
        };

        // Apply 10% eligible coupon (WELCOME10, REF10, or REFER5GET10) if requested
        const originalGrandTotal = Number((grand_total + 9).toFixed(2));
        let appliedCouponCode = '';
        let discountAmount = 0;
        let finalGrandTotal = originalGrandTotal;

        try {
            const resolved = await resolveOrderCoupon(user_id, grand_total, apply_coupon, coupon_code, coupon_codes);
            if (resolved.applied) {
                appliedCouponCode = resolved.couponCode;
                discountAmount = resolved.discountAmount;
                finalGrandTotal = Number((originalGrandTotal - discountAmount).toFixed(2));
            }
        } catch (couponErr) {
            return res.status(400).json({ success: false, message: couponErr.message });
        }

        try {
            await reserveAndDeductOrderStock(orderItems);
        } catch (stockErr) {
            return res.status(stockErr.statusCode || 400).json({ success: false, message: stockErr.message });
        }

        const newOrder = new Order({
            user_id,
            delivery_boy_id: null,
            razorpay_order_id: 'COD_' + Date.now(),
            razorpay_payment_id: 'COD_PAYMENT',
            payment_mode: 'COD',
            payment_status: 'pending',
            stock_deducted: true,
            items: orderItems,
            total_items: orderItems.length,
            total_quantity,
            coupon_code: appliedCouponCode,
            discount_amount: discountAmount,
            original_grand_total: originalGrandTotal,
            grand_total: finalGrandTotal,
            status: 'paid',
            delivery_address: enrichedAddress
        });
        await newOrder.save();

        if (appliedCouponCode) {
            await consumeOrderCoupon(user_id, appliedCouponCode);
        }

        cart.items = [];
        await cart.save();

        res.status(200).json({ success: true, message: 'COD Order placed successfully!', order: newOrder });
    } catch (error) {
        console.error('Error placing COD order:', error);
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

exports.getMyOrders = async (req, res) => {
    try {
        const user_id = req.user.id;
        const orders = await Order.find({ user_id }).sort({ placed_at: -1 });
        const enrichedOrders = await enrichOrdersForUser(orders, user_id);
        res.status(200).json({ success: true, orders: enrichedOrders });
    } catch (error) {
        console.error('Error fetching orders:', error);
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

exports.deleteOrder = async (req, res) => {
    try {
        const user_id = req.user.id;
        const order_id = req.params.id;

        const order = await Order.findOneAndDelete({ _id: order_id, user_id });
        if (!order) {
            return res.status(404).json({ success: false, message: 'Order not found' });
        }

        res.status(200).json({ success: true, message: 'Order removed successfully' });
    } catch (error) {
        console.error('Error deleting order:', error);
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

exports.getAllOrders = async (req, res) => {
    try {
        const orders = await Order.find()
            .populate('user_id', 'first_name last_name email phone')
            .populate('delivery_boy_id', 'first_name last_name phone vehicle_number')
            .sort({ placed_at: -1 });
        res.status(200).json({ success: true, orders });
    } catch (error) {
        console.error('Error fetching all orders:', error);
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

exports.assignDeliveryPartner = async (req, res) => {
    try {
        const { id } = req.params;
        const { delivery_boy_id } = req.body;

        const order = await Order.findById(id);
        if (!order) {
            return res.status(404).json({ success: false, message: 'Order not found' });
        }

        if (!delivery_boy_id) {
            order.delivery_boy_id = null;
            await order.save();
            return res.status(200).json({ success: true, message: 'Delivery partner unassigned', order });
        }

        const partner = await DeliveryBoy.findOne({ _id: delivery_boy_id, approval_status: 'approved' });
        if (!partner) {
            return res.status(404).json({ success: false, message: 'Approved delivery partner not found' });
        }

        order.delivery_boy_id = partner._id;
        await order.save();

        if (partner.status === 'available') {
            partner.status = 'busy';
            await partner.save();
        }

        const updated = await Order.findById(id)
            .populate('user_id', 'first_name last_name email phone')
            .populate('delivery_boy_id', 'first_name last_name phone vehicle_number');

        res.status(200).json({
            success: true,
            message: `Assigned to ${partner.first_name} ${partner.last_name}`,
            order: updated
        });
    } catch (error) {
        console.error('Error assigning delivery partner:', error);
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

exports.updateOrderStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { status } = req.body;

        const validStatuses = ['pending', 'paid', 'packed', 'processing', 'shipped', 'in_transit', 'out_for_delivery', 'delivered', 'cancelled'];
        if (!validStatuses.includes(status)) {
            return res.status(400).json({ success: false, message: 'Invalid status' });
        }

        const order = await Order.findById(id);
        if (!order) {
            return res.status(404).json({ success: false, message: 'Order not found' });
        }

        if (status === 'cancelled' && order.status === 'delivered') {
            return res.status(400).json({ success: false, message: 'Delivered order cannot be cancelled' });
        }

        // Restore medicine stock dynamically if an active stock-deducted order is cancelled
        if (status === 'cancelled' && order.status !== 'cancelled' && order.stock_deducted) {
            await restoreOrderStock(order);
        }

        order.status = status;

        // update tracking timestamps
        if (!order.tracking) {
            order.tracking = {};
        }

        if (status === 'packed') order.tracking.packed_at = new Date();
        if (status === 'processing') order.tracking.processing_at = new Date();
        if (status === 'shipped') order.tracking.shipped_at = new Date();
        if (status === 'in_transit') order.tracking.in_transit_at = new Date();
        if (status === 'out_for_delivery') order.tracking.out_for_delivery_at = new Date();
        if (status === 'delivered') order.tracking.delivered_at = new Date();

        await order.save();

        res.status(200).json({ success: true, message: 'Order status updated', order });
    } catch (error) {
        console.error('Error updating order status:', error);
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

exports.verifyAppointmentPayment = async (req, res) => {
    try {
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature, appointment_id, apply_coupon, coupon_code } = req.body;

        if (!appointment_id) {
            return res.status(400).json({ success: false, message: 'Appointment ID is required' });
        }

        const sign = razorpay_order_id + '|' + razorpay_payment_id;
        const expectedSign = crypto
            .createHmac('sha256', process.env.RAZORPAY_SECRET)
            .update(sign.toString())
            .digest('hex');

        if (razorpay_signature !== expectedSign) {
            return res.status(400).json({ success: false, message: 'Invalid signature sent!' });
        }

        // Update appointment payment status
        const appointment = await Appointment.findById(appointment_id);
        if (!appointment) {
            return res.status(404).json({ success: false, message: 'Appointment not found' });
        }

        const wantsWelcomeCoupon =
            apply_coupon === true || String(coupon_code || '').trim().toUpperCase() === WELCOME_COUPON_CODE;
        if (wantsWelcomeCoupon && !appointment.coupon_code) {
            const payUser = await User.findById(appointment.user_id).select('first_appointment_coupon_used').lean();
            const otherAppts = await Appointment.countDocuments({
                user_id: String(appointment.user_id),
                _id: { $ne: appointment._id },
                status: { $nin: ['cancelled', 'rejected'] }
            });
            if (!payUser?.first_appointment_coupon_used && otherAppts === 0) {
                const baseFee = appointment.original_fee > 0 ? appointment.original_fee : appointment.consultation_fee;
                const calc = calculate10PercentDiscount(baseFee);
                appointment.original_fee = baseFee;
                appointment.discount_amount = calc.discount;
                appointment.coupon_code = WELCOME_COUPON_CODE;
                appointment.consultation_fee = calc.finalAmount;
                await User.findByIdAndUpdate(appointment.user_id, {
                    $set: { first_appointment_coupon_used: true }
                });
            }
        } else if (appointment.coupon_code === WELCOME_COUPON_CODE) {
            await User.findByIdAndUpdate(appointment.user_id, {
                $set: { first_appointment_coupon_used: true }
            });
        }

        appointment.payment_status = 'paid';
        appointment.payment_method = 'upi';
        appointment.awaiting_pharmacist_payment = false;
        appointment.razorpay_payment_id = razorpay_payment_id || null;
        appointment.razorpay_order_id = razorpay_order_id || null;
        await appointment.save();

        // Send payment success email to patient & payment notification to doctor
        try {
            const Patient = require('../models/patientModel');
            const user = await User.findById(appointment.user_id);
            const doctor = await Doctor.findById(appointment.doctor_id);
            const patient = await Patient.findById(appointment.patient_id);
            const patientName = patient ? `${patient.first_name || ''} ${patient.last_name || ''}`.trim() : (user ? `${user.first_name || ''} ${user.last_name || ''}`.trim() : 'Patient');

            if (user && user.email && doctor) {
                await sendAppointmentPaymentSuccessEmail({
                    to: user.email,
                    userName: `${user.first_name || ''} ${user.last_name || ''}`.trim() || 'Valued Patient',
                    doctorName: `${doctor.first_name || ''} ${doctor.last_name || ''}`.trim() || 'Attending Doctor',
                    appointmentDate: appointment.appointment_date,
                    appointmentTime: appointment.appointment_time,
                    consultFee: appointment.consultation_fee,
                    consult_mode: appointment.consult_mode
                });
            }

            if (doctor && doctor.email) {
                await sendDoctorPaymentReceivedEmail({
                    to: doctor.email,
                    doctorName: `${doctor.first_name || ''} ${doctor.last_name || ''}`.trim() || 'Doctor',
                    patientName,
                    appointmentDate: appointment.appointment_date,
                    appointmentTime: appointment.appointment_time,
                    consultFee: appointment.consultation_fee,
                    consult_mode: appointment.consult_mode,
                    appointmentId: appointment._id
                });
            }
        } catch (emailErr) {
            console.error('Payment notification email failed (non-fatal):', emailErr.message);
        }

        res.status(200).json({ success: true, message: 'Appointment payment verified successfully', appointment });
    } catch (error) {
        console.error('Error verifying appointment payment:', error);
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

exports.payAppointmentDirect = async (req, res) => {
    try {
        const { appointment_id, payment_method } = req.body;

        if (!appointment_id) {
            return res.status(400).json({ success: false, message: 'Appointment ID is required' });
        }

        const appointment = await Appointment.findById(appointment_id);
        if (!appointment) {
            return res.status(404).json({ success: false, message: 'Appointment not found' });
        }

        if (appointment.user_id !== req.user.id) {
            return res.status(403).json({ success: false, message: 'Unauthorized to pay for this appointment' });
        }

        if (appointment.status !== 'confirmed') {
            return res.status(400).json({ success: false, message: `Cannot pay for appointment with status "${appointment.status}"` });
        }

        if (appointment.payment_status === 'paid') {
            return res.status(400).json({ success: false, message: 'Appointment fee is already paid' });
        }

        const validMethods = ['cash', 'upi', 'net-banking', 'card'];
        const method = validMethods.includes(payment_method) ? payment_method : 'cash';

        appointment.payment_status = 'paid';
        appointment.payment_method = method;
        appointment.awaiting_pharmacist_payment = false;
        await appointment.save();

        try {
            const Patient = require('../models/patientModel');
            const user = await User.findById(appointment.user_id);
            const doctor = await Doctor.findById(appointment.doctor_id);
            const patient = await Patient.findById(appointment.patient_id);
            const patientName = patient ? `${patient.first_name || ''} ${patient.last_name || ''}`.trim() : (user ? `${user.first_name || ''} ${user.last_name || ''}`.trim() : 'Patient');

            if (user && user.email && doctor) {
                await sendAppointmentPaymentSuccessEmail({
                    to: user.email,
                    userName: `${user.first_name || ''} ${user.last_name || ''}`.trim() || 'Valued Patient',
                    doctorName: `${doctor.first_name || ''} ${doctor.last_name || ''}`.trim() || 'Attending Doctor',
                    appointmentDate: appointment.appointment_date,
                    appointmentTime: appointment.appointment_time,
                    consultFee: appointment.consultation_fee,
                    consult_mode: appointment.consult_mode
                });
            }

            if (doctor && doctor.email) {
                await sendDoctorPaymentReceivedEmail({
                    to: doctor.email,
                    doctorName: `${doctor.first_name || ''} ${doctor.last_name || ''}`.trim() || 'Doctor',
                    patientName,
                    appointmentDate: appointment.appointment_date,
                    appointmentTime: appointment.appointment_time,
                    consultFee: appointment.consultation_fee,
                    consult_mode: appointment.consult_mode,
                    appointmentId: appointment._id
                });
            }
        } catch (emailErr) {
            console.error('Payment notification email failed (non-fatal):', emailErr.message);
        }

        res.status(200).json({
            success: true,
            message: `Payment of ₹${appointment.consultation_fee} recorded successfully (${method.toUpperCase()})`,
            appointment
        });
    } catch (error) {
        console.error('Error in direct appointment payment:', error);
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

exports.processDoctorRefund = async (req, res) => {
    try {
        const appointmentId = req.params.id;

        const appointment = await Appointment.findById(appointmentId);
        if (!appointment) {
            return res.status(404).json({ success: false, message: 'Appointment not found' });
        }

        // Verify doctor authorization
        if (appointment.doctor_id !== req.user.id) {
            return res.status(403).json({ success: false, message: 'Unauthorized. You can only process refunds for your own appointments' });
        }

        // Verify payment status
        if (appointment.payment_status !== 'paid') {
            return res.status(400).json({
                success: false,
                message: `Refund cannot be processed because appointment payment status is "${appointment.payment_status}" (must be "paid")`
            });
        }

        // Check refund eligibility condition:
        // Situation 1: Doctor cancelled appointment after confirm and payment
        // Situation 2: Appointment expired because doctor did not join/complete meeting
        const isCancelledByDoc = appointment.status === 'cancelled' && appointment.cancelled_by === 'doctor';
        const isExpired = appointment.status === 'expired';

        if (!isCancelledByDoc && !isExpired) {
            return res.status(400).json({
                success: false,
                message: 'Refund button is only enabled when the appointment was cancelled by doctor after payment or expired due to doctor non-attendance.'
            });
        }

        if (appointment.refund_status === 'not_applicable') {
            return res.status(400).json({
                success: false,
                message: 'Refund is not applicable for this appointment (Patient did not join / visit clinic).'
            });
        }

        if (appointment.refund_status === 'refunded') {
            return res.status(400).json({ success: false, message: 'Refund has already been processed for this appointment.' });
        }

        let razorpayRefundId = null;

        // Process Razorpay API refund if razorpay_payment_id exists
        if (appointment.razorpay_payment_id) {
            try {
                const refundOptions = {
                    amount: Math.round(appointment.consultation_fee * 100),
                    speed: 'optimum',
                    notes: {
                        reason: appointment.cancel_reason || (isExpired ? 'Appointment expired refund' : 'Doctor cancellation refund')
                    }
                };
                const refundRes = await razorpayInstance.payments.refund(appointment.razorpay_payment_id, refundOptions);
                if (refundRes && refundRes.id) {
                    razorpayRefundId = refundRes.id;
                }
            } catch (razorpayErr) {
                console.error('Razorpay API refund error (proceeding with DB refund status update):', razorpayErr.message);
            }
        }

        appointment.payment_status = 'refunded';
        appointment.refund_status = 'refunded';
        appointment.refund_percentage = 100;
        appointment.refund_amount = appointment.consultation_fee;
        appointment.refund_processed_at = new Date();
        if (razorpayRefundId) {
            appointment.razorpay_refund_id = razorpayRefundId;
        }
        await appointment.save();

        // Send refund email to patient / user / pharmacist
        try {
            const user = await User.findById(appointment.user_id);
            const doctor = await Doctor.findById(appointment.doctor_id);
            const userName = user ? `${user.first_name || ''} ${user.last_name || ''}`.trim() : 'Valued Patient';
            const doctorName = doctor ? `${doctor.first_name || ''} ${doctor.last_name || ''}`.trim() : 'Attending Doctor';
            const recipientEmail = user?.email;

            if (recipientEmail) {
                await sendAppointmentRefundEmail({
                    to: recipientEmail,
                    userName,
                    doctorName,
                    appointmentDate: appointment.appointment_date,
                    appointmentTime: appointment.appointment_time,
                    refundAmount: appointment.consultation_fee,
                    reason: appointment.cancel_reason || (isExpired ? 'Appointment expired without doctor consultation' : 'Appointment cancelled by doctor'),
                    appointmentId: appointment._id
                });
            }
        } catch (emailErr) {
            console.error('Refund email notification failed (non-fatal):', emailErr.message);
        }

        res.status(200).json({
            success: true,
            message: `100% Refund of ₹${appointment.consultation_fee} processed successfully`,
            appointment
        });

    } catch (error) {
        console.error('Error processing doctor refund:', error);
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

exports.submitOrderItemReview = reviewController.submitOrderReview;

exports.requestOrderExchangeReturn = async (req, res) => {
    try {
        const { id } = req.params;
        const { medicine_id, item_index, exchange_type, exchange_reason, condition_accepted, customer_upi, user_photo_base64 } = req.body || {};

        const normalizedType = exchange_type === 'return' ? 'return' : 'exchange';
        const isConditionAccepted = condition_accepted === true || condition_accepted === 'true';

        const order = await Order.findById(id);
        if (!order) {
            return res.status(404).json({ success: false, message: 'Order not found' });
        }

        if (order.user_id !== req.user.id) {
            return res.status(403).json({ success: false, message: 'Unauthorized to modify this order' });
        }

        if (order.status !== 'delivered') {
            return res.status(400).json({
                success: false,
                message: 'Exchange/return option is available only after the product is delivered'
            });
        }

        if (!isConditionAccepted) {
            return res.status(400).json({
                success: false,
                message: 'Please accept that the product is in its real condition only'
            });
        }

        const deliveredAt = new Date(
            (order.tracking && order.tracking.delivered_at) || order.updatedAt || order.placed_at || order.createdAt || Date.now()
        );
        const closingDate = new Date(deliveredAt.getTime() + SEVEN_DAYS_MS);
        const now = new Date();

        if (now.getTime() > closingDate.getTime()) {
            const closingStr = closingDate.toLocaleDateString('en-IN', {
                day: 'numeric',
                month: 'short',
                year: 'numeric'
            });
            return res.status(400).json({
                success: false,
                message: `Exchange/return window closed on ${closingStr}`
            });
        }

        const parsedIdx = item_index !== undefined && item_index !== '' ? Number(item_index) : undefined;
        const idx = findOrderItemIndex(order, medicine_id, Number.isInteger(parsedIdx) ? parsedIdx : undefined);
        if (idx === -1) {
            return res.status(404).json({ success: false, message: 'Order item not found' });
        }

        if (order.items[idx].exchange_status && order.items[idx].exchange_status !== 'none') {
            return res.status(400).json({
                success: false,
                message: `${order.items[idx].exchange_type === 'return' ? 'Return' : 'Exchange'} request already submitted`
            });
        }

        // Upload optional user photo (Return / Exchange condition photo for Pharmacist)
        let userPhotoUrl = '';
        if (req.file && req.file.buffer) {
            const dataURI = `data:${req.file.mimetype || 'image/jpeg'};base64,${Buffer.from(req.file.buffer).toString('base64')}`;
            try {
                const up = await cloudinary.uploader.upload(dataURI, { folder: 'medipulse/exchange_return_user_photos' });
                userPhotoUrl = up.secure_url;
            } catch {
                userPhotoUrl = dataURI;
            }
        } else if (typeof user_photo_base64 === 'string' && user_photo_base64.startsWith('data:image/')) {
            try {
                const up = await cloudinary.uploader.upload(user_photo_base64, { folder: 'medipulse/exchange_return_user_photos' });
                userPhotoUrl = up.secure_url;
            } catch {
                userPhotoUrl = user_photo_base64;
            }
        }

        order.items[idx].exchange_status = 'requested';
        order.items[idx].exchange_type = normalizedType;
        order.items[idx].exchange_reason = typeof exchange_reason === 'string' ? exchange_reason.trim() : '';
        order.items[idx].exchange_condition_accepted = true;
        order.items[idx].exchange_requested_at = now;
        order.items[idx].exchange_stage = 'requested';
        order.items[idx].exchange_user_photo = userPhotoUrl;
        order.items[idx].exchange_customer_upi = typeof customer_upi === 'string' ? customer_upi.trim() : '';
        order.items[idx].exchange_refund_amount = normalizedType === 'return' ? Number(order.items[idx].subtotal || 0) : 0;
        order.items[idx].exchange_refund_status = normalizedType === 'return' ? 'pending' : '';
        order.markModified('items');
        await order.save();
        const [enrichedOrder] = await enrichOrdersForUser([order], req.user.id);

        res.status(200).json({
            success: true,
            message: `${normalizedType === 'return' ? 'Return' : 'Exchange'} request submitted successfully`,
            order: enrichedOrder || order
        });
    } catch (error) {
        console.error('Error submitting exchange/return request:', error);
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};


