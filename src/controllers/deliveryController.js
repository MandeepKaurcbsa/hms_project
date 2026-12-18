const DeliveryBoy = require('../models/deliveryBoyModel');
const Order = require('../models/orderModel');
const User = require('../models/userModel');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { sendDeliveryOtpEmail } = require('../services/emailService');

exports.registerDeliveryBoy = async (req, res) => {
    try {
        const { first_name, last_name, email, password, phone, vehicle_number } = req.body;
        const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';

        if (!first_name || !last_name || !normalizedEmail || !password || !phone || !vehicle_number) {
            return res.status(400).json({ success: false, message: 'All fields are required' });
        }

        const existingUser = await DeliveryBoy.findOne({ email: normalizedEmail });
        if (existingUser) {
            return res.status(400).json({ success: false, message: 'Email already exists' });
        }

        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);

        const newDeliveryBoy = new DeliveryBoy({
            first_name: first_name.trim(),
            last_name: last_name.trim(),
            email: normalizedEmail,
            password: hashedPassword,
            phone: phone.trim(),
            vehicle_number: vehicle_number.trim(),
            status: 'offline',
            approval_status: 'pending'
        });
        await newDeliveryBoy.save();

        res.status(201).json({
            success: true,
            pendingApproval: true,
            message: 'Registration request sent to Admin! You can log in once approved.'
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

exports.loginDeliveryBoy = async (req, res) => {
    try {
        const { email, password } = req.body;
        const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
        if (!normalizedEmail || !password) {
            return res.status(400).json({ success: false, message: 'Email and password are required' });
        }

        const deliveryBoy = await DeliveryBoy.findOne({ email: normalizedEmail });
        if (!deliveryBoy) return res.status(400).json({ success: false, message: 'Invalid credentials' });

        const isMatch = await bcrypt.compare(password, deliveryBoy.password);
        if (!isMatch) return res.status(400).json({ success: false, message: 'Invalid credentials' });

        if (deliveryBoy.approval_status === 'pending') {
            return res.status(403).json({
                success: false,
                approval_status: 'pending',
                message: 'Your registration request is pending Admin approval. Please wait for approval before logging in.'
            });
        }

        if (deliveryBoy.approval_status === 'rejected') {
            const reason = deliveryBoy.rejection_reason ? `: ${deliveryBoy.rejection_reason}` : '.';
            return res.status(403).json({
                success: false,
                approval_status: 'rejected',
                message: `Your registration request was rejected by Admin${reason}`
            });
        }

        if (deliveryBoy.status === 'offline') {
            deliveryBoy.status = 'available';
            await deliveryBoy.save();
        }

        const token = jwt.sign({ id: deliveryBoy._id, role: 'delivery' }, process.env.JWT_SECRET || 'secret', { expiresIn: '7d' });
        const safePartner = deliveryBoy.toObject();
        delete safePartner.password;

        res.status(200).json({ success: true, message: 'Login successful', token, deliveryBoy: safePartner });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

// Admin: Get all delivery partner registration requests
exports.getAllDeliveryPartners = async (req, res) => {
    try {
        const partners = await DeliveryBoy.find()
            .select('-password')
            .sort({ createdAt: -1 });
        res.status(200).json({
            success: true,
            partners
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch delivery partners', error: error.message });
    }
};

// Admin: Approve delivery partner
exports.approveDeliveryPartner = async (req, res) => {
    try {
        const partner = await DeliveryBoy.findById(req.params.id);
        if (!partner) {
            return res.status(404).json({ success: false, message: 'Delivery partner not found' });
        }

        partner.approval_status = 'approved';
        partner.rejection_reason = '';
        partner.approved_at = new Date();
        if (partner.status === 'offline') {
            partner.status = 'available';
        }
        await partner.save();

        const safePartner = partner.toObject();
        delete safePartner.password;
        res.status(200).json({
            success: true,
            message: `${partner.first_name} ${partner.last_name} approved successfully`,
            partner: safePartner
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to approve delivery partner', error: error.message });
    }
};

// Admin: Reject delivery partner
exports.rejectDeliveryPartner = async (req, res) => {
    try {
        const { reason } = req.body || {};
        const partner = await DeliveryBoy.findById(req.params.id);
        if (!partner) {
            return res.status(404).json({ success: false, message: 'Delivery partner not found' });
        }

        partner.approval_status = 'rejected';
        partner.status = 'offline';
        partner.rejection_reason = typeof reason === 'string' ? reason.trim() : '';
        await partner.save();

        const safePartner = partner.toObject();
        delete safePartner.password;
        res.status(200).json({
            success: true,
            message: `${partner.first_name} ${partner.last_name} rejected`,
            partner: safePartner
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to reject delivery partner', error: error.message });
    }
};

exports.getMyAssignedOrders = async (req, res) => {
    try {
        const delivery_boy_id = req.user.id;
        const orders = await Order.find({ delivery_boy_id }).populate('user_id', 'first_name last_name phone email').sort({ placed_at: -1 });
        res.status(200).json({ success: true, orders });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

exports.updateOrderStatus = async (req, res) => {
    try {
        const delivery_boy_id = req.user.id;
        const { order_id } = req.params;
        const { status } = req.body;
        
        const validStatuses = ['shipped', 'out_for_delivery', 'delivered'];
        if (!validStatuses.includes(status)) {
            return res.status(400).json({ success: false, message: 'Invalid status for delivery boy' });
        }
        
        const order = await Order.findOne({ _id: order_id, delivery_boy_id });
        if (!order) return res.status(404).json({ success: false, message: 'Order not found or not assigned to you' });
        
        order.status = status;
        if (!order.tracking) order.tracking = {};
        
        if (status === 'out_for_delivery') {
            order.tracking.out_for_delivery_at = new Date();
            // Generate 6-digit Delivery OTP
            const otp = Math.floor(100000 + Math.random() * 900000).toString();
            order.delivery_otp = otp;
            order.is_otp_verified = false;
            order.estimated_delivery_minutes = 25;
            order.estimated_delivery_time = new Date(Date.now() + 25 * 60000);

            // Send Email notification to user with OTP
            const user = await User.findById(order.user_id);
            const deliveryBoy = await DeliveryBoy.findById(delivery_boy_id);
            if (user && user.email) {
                sendDeliveryOtpEmail({
                    to: user.email,
                    userName: `${user.first_name || 'Customer'} ${user.last_name || ''}`.trim(),
                    orderId: order._id.toString(),
                    otp: otp,
                    estimatedMinutes: 25,
                    address: order.delivery_address,
                    deliveryBoyName: deliveryBoy ? `${deliveryBoy.first_name} ${deliveryBoy.last_name}` : '',
                    deliveryBoyPhone: deliveryBoy ? deliveryBoy.phone : ''
                }).catch(err => console.error('Failed sending delivery OTP email (non-fatal):', err.message));
            }
        }
        
        if (status === 'delivered') {
            // Require OTP verification if not verified
            if (order.delivery_otp && !order.is_otp_verified) {
                return res.status(400).json({
                    success: false,
                    message: 'Delivery OTP verification required. Please verify customer OTP first.'
                });
            }
            order.tracking.delivered_at = new Date();
            if (order.payment_mode === 'COD') {
                order.payment_status = 'paid';
            }
            // Free up the delivery boy
            await DeliveryBoy.findByIdAndUpdate(delivery_boy_id, { status: 'available' });
        }
        
        await order.save();
        res.status(200).json({ success: true, message: 'Order updated', order });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

exports.verifyOtpAndDeliver = async (req, res) => {
    try {
        const delivery_boy_id = req.user.id;
        const { order_id } = req.params;
        const { otp } = req.body;

        if (!otp) {
            return res.status(400).json({ success: false, message: 'Please enter the 6-digit OTP' });
        }

        const order = await Order.findOne({ _id: order_id, delivery_boy_id });
        if (!order) {
            return res.status(404).json({ success: false, message: 'Order not found or not assigned to you' });
        }

        if (!order.delivery_otp) {
            return res.status(400).json({ success: false, message: 'No OTP generated for this order' });
        }

        if (order.delivery_otp.trim() !== otp.toString().trim()) {
            return res.status(400).json({ success: false, message: 'Invalid OTP! Please ask customer for the 6-digit OTP sent to their email.' });
        }

        order.is_otp_verified = true;
        order.status = 'delivered';
        if (!order.tracking) order.tracking = {};
        order.tracking.delivered_at = new Date();
        
        if (order.payment_mode === 'COD') {
            order.payment_status = 'paid';
        }

        await order.save();
        // Free up delivery boy
        await DeliveryBoy.findByIdAndUpdate(delivery_boy_id, { status: 'available' });

        res.status(200).json({
            success: true,
            message: '✅ OTP verified successfully! Order marked as DELIVERED.',
            order
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

