const SupportTicket = require('../models/supportTicketModel');

exports.createTicket = async (req, res) => {
  try {
    const { order_id, medicine_id, medicine_name, query_type, category, subject, message } = req.body;

    if (!category || !message || !String(message).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Category and issue description are required',
      });
    }

    const ticket = await SupportTicket.create({
      user_id: String(req.user.id),
      order_id: order_id || null,
      medicine_id: medicine_id || null,
      medicine_name: medicine_name || '',
      query_type: query_type === 'non_order' ? 'non_order' : 'order',
      category: String(category).trim(),
      subject: typeof subject === 'string' ? subject.trim() : String(category).trim(),
      message: String(message).trim(),
      status: 'open',
    });

    res.status(201).json({
      success: true,
      message: 'Support query submitted successfully',
      ticket,
    });
  } catch (error) {
    console.error('Error creating support ticket:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

exports.getMyTickets = async (req, res) => {
  try {
    const tickets = await SupportTicket.find({ user_id: String(req.user.id) }).sort({
      createdAt: -1,
    });
    res.status(200).json({ success: true, tickets });
  } catch (error) {
    console.error('Error fetching support tickets:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

exports.updateTicketStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    const allowed = ['open', 'in_progress', 'resolved'];
    if (!allowed.includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid ticket status' });
    }

    const ticket = await SupportTicket.findById(id);
    if (!ticket) {
      return res.status(404).json({ success: false, message: 'Support ticket not found' });
    }

    if (ticket.user_id !== String(req.user.id)) {
      return res.status(403).json({ success: false, message: 'Unauthorized to update this ticket' });
    }

    ticket.status = status;
    await ticket.save();

    res.status(200).json({
      success: true,
      message: `Issue marked as ${status}`,
      ticket,
    });
  } catch (error) {
    console.error('Error updating support ticket status:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};
