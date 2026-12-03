import 'package:flutter/material.dart';

import '../api_client.dart';
import '../models.dart';

class NotificationsScreen extends StatefulWidget {
  final SmartCampusApiClient api;

  const NotificationsScreen({super.key, required this.api});

  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen> {
  bool _loading = true;
  List<NotificationItem> _items = <NotificationItem>[];
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    final res = await widget.api.getNotifications();
    if (!mounted) return;
    setState(() {
      _loading = false;
      if (res.ok && res.data != null) {
        _items = res.data!.items;
      } else {
        _error = res.errorMessage;
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Notifications'),
        actions: [
          TextButton(
            onPressed: () async {
              await widget.api.markAllNotificationsRead();
              await _load();
            },
            child: const Text('Mark all read'),
          ),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(child: Text(_error!))
              : _items.isEmpty
                  ? const Center(child: Text('No notifications yet.'))
                  : RefreshIndicator(
                      onRefresh: _load,
                      child: ListView.builder(
                        padding: const EdgeInsets.all(16),
                        itemCount: _items.length,
                        itemBuilder: (context, index) {
                          final item = _items[index];
                          return Card(
                            child: ListTile(
                              title: Text(item.title),
                              subtitle: Text(item.body),
                              trailing: item.readAt == null
                                  ? TextButton(
                                      onPressed: () async {
                                        await widget.api.markNotificationRead(item.id);
                                        await _load();
                                      },
                                      child: const Text('Read'),
                                    )
                                  : const Icon(Icons.done, size: 18),
                            ),
                          );
                        },
                      ),
                    ),
    );
  }
}

class ProfileWhatsAppScreen extends StatefulWidget {
  final SmartCampusApiClient api;
  final UserProfile user;

  const ProfileWhatsAppScreen({super.key, required this.api, required this.user});

  @override
  State<ProfileWhatsAppScreen> createState() => _ProfileWhatsAppScreenState();
}

class _ProfileWhatsAppScreenState extends State<ProfileWhatsAppScreen> {
  final _phoneCtrl = TextEditingController();
  final _otpCtrl = TextEditingController();
  String? _linkedPhone;
  String? _statusMessage;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _phoneCtrl.dispose();
    _otpCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final res = await widget.api.getWhatsAppPhone();
    if (!mounted) return;
    setState(() {
      _linkedPhone = res.ok ? res.data : null;
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Profile & WhatsApp')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: ListTile(
              title: Text(widget.user.name),
              subtitle: Text('${widget.user.email} · ${widget.user.role}'),
            ),
          ),
          const SizedBox(height: 12),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('WhatsApp Linking', style: Theme.of(context).textTheme.titleMedium),
                  const SizedBox(height: 8),
                  Text(
                    _linkedPhone != null
                        ? 'Verified number: $_linkedPhone'
                        : 'No verified WhatsApp number linked yet.',
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: _phoneCtrl,
                    decoration: const InputDecoration(
                      labelText: 'Phone Number (E.164)',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 8),
                  FilledButton(
                    onPressed: () async {
                      final res = await widget.api.requestWhatsAppOtp(_phoneCtrl.text.trim());
                      if (!mounted) return;
                      setState(() {
                        _statusMessage =
                            res.ok ? 'OTP sent! Enter the code below.' : res.errorMessage;
                      });
                    },
                    child: const Text('Send OTP'),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: _otpCtrl,
                    decoration: const InputDecoration(
                      labelText: '6-digit OTP',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 8),
                  OutlinedButton(
                    onPressed: () async {
                      final res = await widget.api.verifyWhatsAppOtp(
                        _phoneCtrl.text.trim(),
                        _otpCtrl.text.trim(),
                      );
                      if (!mounted) return;
                      setState(() {
                        _statusMessage = res.ok ? 'WhatsApp number verified!' : res.errorMessage;
                      });
                      if (res.ok) await _load();
                    },
                    child: const Text('Verify OTP'),
                  ),
                  if (_statusMessage != null) ...[
                    const SizedBox(height: 8),
                    Text(_statusMessage!),
                  ],
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class ApprovalsScreen extends StatefulWidget {
  final SmartCampusApiClient api;

  const ApprovalsScreen({super.key, required this.api});

  @override
  State<ApprovalsScreen> createState() => _ApprovalsScreenState();
}

class _ApprovalsScreenState extends State<ApprovalsScreen> {
  bool _loading = true;
  List<PendingStudentItem> _pending = <PendingStudentItem>[];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final res = await widget.api.getPendingStudents();
    if (!mounted) return;
    setState(() {
      _loading = false;
      _pending = res.ok ? (res.data ?? <PendingStudentItem>[]) : <PendingStudentItem>[];
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Student Verifications')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _pending.isEmpty
              ? const Center(child: Text('No pending student verifications.'))
              : ListView.builder(
                  padding: const EdgeInsets.all(16),
                  itemCount: _pending.length,
                  itemBuilder: (context, index) {
                    final item = _pending[index];
                    return Card(
                      child: ListTile(
                        title: Text(item.studentName),
                        subtitle: Text('${item.sectionName} · ${item.rollNumber ?? ''}'),
                        trailing: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            IconButton(
                              icon: const Icon(Icons.check, color: Colors.teal),
                              onPressed: () async {
                                await widget.api.decideStudentVerification(
                                  item.enrollmentId,
                                  'approve',
                                );
                                await _load();
                              },
                            ),
                            IconButton(
                              icon: const Icon(Icons.close, color: Colors.red),
                              onPressed: () async {
                                await widget.api.decideStudentVerification(
                                  item.enrollmentId,
                                  'reject',
                                );
                                await _load();
                              },
                            ),
                          ],
                        ),
                      ),
                    );
                  },
                ),
    );
  }
}
