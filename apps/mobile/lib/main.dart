import 'package:flutter/material.dart';

import 'src/api_client.dart';
import 'src/models.dart';
import 'src/screens/dashboard_tab.dart';
import 'src/screens/events_calendar_screens.dart';
import 'src/screens/notes_screen.dart';
import 'src/screens/notifications_profile_screens.dart';
import 'src/screens/timetable_screen.dart';

void main() {
  runApp(SmartCampusApp(apiClient: SmartCampusApiClient()));
}

/// SmartCampus AI mobile client.
///
/// Thin client over the shared Express API + PostgreSQL backend (AGENTS.md).
class SmartCampusApp extends StatelessWidget {
  final SmartCampusApiClient? apiClient;

  const SmartCampusApp({super.key, this.apiClient});

  @override
  Widget build(BuildContext context) {
    final client = apiClient ?? SmartCampusApiClient();
    return MaterialApp(
      title: 'SmartCampus AI',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF0D9488),
          brightness: Brightness.light,
        ),
        scaffoldBackgroundColor: const Color(0xFFF7F9F9),
        useMaterial3: true,
      ),
      home: AuthGate(api: client),
    );
  }
}

class AuthGate extends StatefulWidget {
  final SmartCampusApiClient api;

  const AuthGate({super.key, required this.api});

  @override
  State<AuthGate> createState() => _AuthGateState();
}

class _AuthGateState extends State<AuthGate> {
  bool _checking = true;
  UserProfile? _user;
  String? _error;

  @override
  void initState() {
    super.initState();
    _checkSession();
  }

  Future<void> _checkSession() async {
    setState(() {
      _checking = true;
      _error = null;
    });
    final token = await widget.api.tokenStorage.readToken();
    if (token == null || token.isEmpty) {
      if (!mounted) return;
      setState(() {
        _user = null;
        _checking = false;
      });
      return;
    }
    final res = await widget.api.getMe();
    if (!mounted) return;
    setState(() {
      _user = res.ok ? res.data : null;
      _error = res.ok ? null : res.errorMessage;
      _checking = false;
    });
  }

  Future<void> _signInWithToken(String token) async {
    await widget.api.tokenStorage.writeToken(token);
    await _checkSession();
  }

  Future<void> _logout() async {
    await widget.api.logout();
    await _checkSession();
  }

  @override
  Widget build(BuildContext context) {
    if (_checking) {
      return const Scaffold(
        body: Center(child: CircularProgressIndicator()),
      );
    }
    if (_user == null) {
      return SignInScreen(
        apiBaseUrl: widget.api.baseUrl,
        errorMessage: _error,
        onTokenSubmitted: _signInWithToken,
      );
    }
    return AppHomeShell(
      api: widget.api,
      user: _user!,
      onLogout: _logout,
    );
  }
}

class SignInScreen extends StatefulWidget {
  final String apiBaseUrl;
  final String? errorMessage;
  final Future<void> Function(String token) onTokenSubmitted;

  const SignInScreen({
    super.key,
    required this.apiBaseUrl,
    this.errorMessage,
    required this.onTokenSubmitted,
  });

  @override
  State<SignInScreen> createState() => _SignInScreenState();
}

class _SignInScreenState extends State<SignInScreen> {
  final _tokenController = TextEditingController();
  bool _showTokenEntry = false;

  @override
  void dispose() {
    _tokenController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final oauthUrl = '${widget.apiBaseUrl}/auth/google/start?surface=mobile';
    return Scaffold(
      appBar: AppBar(title: const Text('SmartCampus AI')),
      body: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: Card(
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    'SmartCampus AI',
                    style: Theme.of(context).textTheme.headlineSmall,
                  ),
                  const SizedBox(height: 8),
                  const Text(
                    'AI-powered academic notes, live timetable, campus events, and WhatsApp assistant.',
                  ),
                  const SizedBox(height: 16),
                  FilledButton.icon(
                    onPressed: () {
                      setState(() => _showTokenEntry = true);
                    },
                    icon: const Icon(Icons.login),
                    label: const Text('Sign in with Google'),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    'PKCE OAuth endpoint: $oauthUrl',
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                  if (_showTokenEntry) ...[
                    const SizedBox(height: 16),
                    TextField(
                      controller: _tokenController,
                      decoration: const InputDecoration(
                        labelText: 'Session Bearer Token',
                        border: OutlineInputBorder(),
                      ),
                    ),
                    const SizedBox(height: 8),
                    OutlinedButton(
                      onPressed: () {
                        final token = _tokenController.text.trim();
                        if (token.isNotEmpty) {
                          widget.onTokenSubmitted(token);
                        }
                      },
                      child: const Text('Continue with Token'),
                    ),
                  ],
                  if (widget.errorMessage != null) ...[
                    const SizedBox(height: 12),
                    Text(
                      widget.errorMessage!,
                      style: TextStyle(color: Theme.of(context).colorScheme.error),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class AppHomeShell extends StatefulWidget {
  final SmartCampusApiClient api;
  final UserProfile user;
  final Future<void> Function() onLogout;

  const AppHomeShell({
    super.key,
    required this.api,
    required this.user,
    required this.onLogout,
  });

  @override
  State<AppHomeShell> createState() => _AppHomeShellState();
}

class _AppHomeShellState extends State<AppHomeShell> {
  int _tabIndex = 0;

  void _openRoute(Widget screen) {
    Navigator.of(context).pop();
    Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => screen));
  }

  @override
  Widget build(BuildContext context) {
    final isStaff =
        widget.user.role == 'teacher' ||
        widget.user.role == 'hod' ||
        widget.user.role == 'admin';

    final pages = <Widget>[
      DashboardTab(
        api: widget.api,
        user: widget.user,
        onOpenNotes: () => setState(() => _tabIndex = 1),
        onOpenEvents: () => setState(() => _tabIndex = 2),
        onOpenTimetable: () => setState(() => _tabIndex = 3),
        onOpenNotifications: () {
          Navigator.of(context).push(
            MaterialPageRoute<void>(
              builder: (_) => NotificationsScreen(api: widget.api),
            ),
          );
        },
      ),
      NotesScreen(api: widget.api),
      EventsScreen(api: widget.api),
      TimetableScreen(api: widget.api),
    ];

    return Scaffold(
      appBar: AppBar(
        title: const Text('SmartCampus AI'),
        actions: [
          IconButton(
            tooltip: 'Notifications',
            icon: const Icon(Icons.notifications_outlined),
            onPressed: () {
              Navigator.of(context).push(
                MaterialPageRoute<void>(
                  builder: (_) => NotificationsScreen(api: widget.api),
                ),
              );
            },
          ),
        ],
      ),
      drawer: Drawer(
        child: ListView(
          padding: EdgeInsets.zero,
          children: [
            UserAccountsDrawerHeader(
              decoration: const BoxDecoration(color: Color(0xFF0D9488)),
              accountName: Text(widget.user.name),
              accountEmail: Text('${widget.user.email} (${widget.user.role})'),
            ),
            ListTile(
              leading: const Icon(Icons.home_outlined),
              title: const Text('Home'),
              onTap: () {
                Navigator.of(context).pop();
                setState(() => _tabIndex = 0);
              },
            ),
            ListTile(
              leading: const Icon(Icons.menu_book_outlined),
              title: const Text('Notes'),
              onTap: () {
                Navigator.of(context).pop();
                setState(() => _tabIndex = 1);
              },
            ),
            ListTile(
              leading: const Icon(Icons.event_outlined),
              title: const Text('Events'),
              onTap: () {
                Navigator.of(context).pop();
                setState(() => _tabIndex = 2);
              },
            ),
            // Calendar lives in the navigation drawer, never on the first homepage (AGENTS.md §8)
            ListTile(
              leading: const Icon(Icons.calendar_month_outlined),
              title: const Text('Calendar'),
              onTap: () => _openRoute(CalendarScreen(api: widget.api)),
            ),
            ListTile(
              leading: const Icon(Icons.schedule_outlined),
              title: const Text('Timetable'),
              onTap: () {
                Navigator.of(context).pop();
                setState(() => _tabIndex = 3);
              },
            ),
            ListTile(
              leading: const Icon(Icons.notifications_outlined),
              title: const Text('Notifications'),
              onTap: () => _openRoute(NotificationsScreen(api: widget.api)),
            ),
            ListTile(
              leading: const Icon(Icons.person_outline),
              title: const Text('Profile & WhatsApp'),
              onTap: () => _openRoute(
                ProfileWhatsAppScreen(api: widget.api, user: widget.user),
              ),
            ),
            if (isStaff)
              ListTile(
                leading: const Icon(Icons.verified_user_outlined),
                title: const Text('Approvals'),
                onTap: () => _openRoute(ApprovalsScreen(api: widget.api)),
              ),
            const Divider(),
            ListTile(
              leading: const Icon(Icons.logout),
              title: const Text('Sign out'),
              onTap: () async {
                Navigator.of(context).pop();
                await widget.onLogout();
              },
            ),
          ],
        ),
      ),
      body: pages[_tabIndex],
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tabIndex,
        onDestinationSelected: (idx) => setState(() => _tabIndex = idx),
        destinations: const [
          NavigationDestination(icon: Icon(Icons.home_outlined), label: 'Home'),
          NavigationDestination(icon: Icon(Icons.menu_book_outlined), label: 'Notes'),
          NavigationDestination(icon: Icon(Icons.event_outlined), label: 'Events'),
          NavigationDestination(icon: Icon(Icons.schedule_outlined), label: 'Timetable'),
        ],
      ),
    );
  }
}
