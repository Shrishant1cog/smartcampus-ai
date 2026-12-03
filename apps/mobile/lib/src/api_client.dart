import 'dart:convert';
import 'package:http/http.dart' as http;

import 'models.dart';
import 'token_storage.dart';

class ApiResponse<T> {
  final bool ok;
  final T? data;
  final String? errorMessage;

  const ApiResponse({required this.ok, this.data, this.errorMessage});
}

class SmartCampusApiClient {
  final String baseUrl;
  final TokenStorage tokenStorage;
  final http.Client _http;

  SmartCampusApiClient({
    String? baseUrl,
    TokenStorage? tokenStorage,
    http.Client? httpClient,
  })  : baseUrl = baseUrl ??
            const String.fromEnvironment(
              'API_BASE_URL',
              defaultValue: 'http://10.0.2.2:4000',
            ),
        tokenStorage = tokenStorage ?? SecureTokenStorage(),
        _http = httpClient ?? http.Client();

  Future<Map<String, String>> _headers() async {
    final token = await tokenStorage.readToken();
    return <String, String>{
      'Content-Type': 'application/json',
      if (token != null && token.isNotEmpty) 'Authorization': 'Bearer $token',
    };
  }

  Future<ApiResponse<T>> _request<T>(
    String method,
    String path, {
    Map<String, dynamic>? body,
    required T Function(Map<String, dynamic> data) parse,
  }) async {
    try {
      final uri = Uri.parse('$baseUrl$path');
      final headers = await _headers();
      late final http.Response res;
      if (method == 'GET') {
        res = await _http.get(uri, headers: headers);
      } else if (method == 'POST') {
        res = await _http.post(
          uri,
          headers: headers,
          body: jsonEncode(body ?? <String, dynamic>{}),
        );
      } else if (method == 'DELETE') {
        res = await _http.delete(uri, headers: headers);
      } else {
        throw UnsupportedError('Unsupported method: $method');
      }

      final decoded = jsonDecode(res.body) as Map<String, dynamic>;
      if (decoded['ok'] == true) {
        final data = decoded['data'] as Map<String, dynamic>? ?? <String, dynamic>{};
        return ApiResponse<T>(ok: true, data: parse(data));
      }
      final err = decoded['error'] as Map<String, dynamic>?;
      return ApiResponse<T>(
        ok: false,
        errorMessage: err?['message'] as String? ?? 'Request failed (${res.statusCode})',
      );
    } catch (_) {
      return const ApiResponse(
        ok: false,
        errorMessage: 'Unable to connect to SmartCampus API',
      );
    }
  }

  Future<ApiResponse<UserProfile>> getMe() {
    return _request(
      'GET',
      '/auth/me',
      parse: (data) => UserProfile.fromJson(data['user'] as Map<String, dynamic>),
    );
  }

  Future<void> logout() async {
    await _request('POST', '/auth/logout', parse: (_) => true);
    await tokenStorage.deleteToken();
  }

  Future<ApiResponse<CurrentNextClasses>> getCurrentAndNextClass() {
    return _request(
      'GET',
      '/timetable/now',
      parse: CurrentNextClasses.fromJson,
    );
  }

  Future<ApiResponse<List<TimetableCell>>> getTimetable() {
    return _request(
      'GET',
      '/timetable',
      parse: (data) => (data['entries'] as List<dynamic>? ?? <dynamic>[])
          .map((e) => TimetableCell.fromJson(e as Map<String, dynamic>))
          .toList(),
    );
  }

  Future<ApiResponse<List<EventItem>>> getEvents({String? type, int limit = 30}) {
    final query = <String>['limit=$limit'];
    if (type != null && type.isNotEmpty) query.add('type=$type');
    return _request(
      'GET',
      '/events?${query.join('&')}',
      parse: (data) => (data['events'] as List<dynamic>? ?? <dynamic>[])
          .map((e) => EventItem.fromJson(e as Map<String, dynamic>))
          .toList(),
    );
  }

  Future<ApiResponse<Map<String, List<EventItem>>>> getCalendarEvents() {
    return _request(
      'GET',
      '/events/calendar',
      parse: (data) {
        final raw = data['byDate'] as Map<String, dynamic>? ?? <String, dynamic>{};
        return raw.map(
          (key, value) => MapEntry(
            key,
            (value as List<dynamic>)
                .map((e) => EventItem.fromJson(e as Map<String, dynamic>))
                .toList(),
          ),
        );
      },
    );
  }

  Future<ApiResponse<List<LibraryResource>>> getLibraryResources({
    String? query,
    bool bookmarked = false,
  }) {
    final params = <String>[];
    if (query != null && query.isNotEmpty) {
      params.add('q=${Uri.encodeQueryComponent(query)}');
    }
    if (bookmarked) params.add('bookmarked=true');
    final qs = params.isEmpty ? '' : '?${params.join('&')}';
    return _request(
      'GET',
      '/library/resources$qs',
      parse: (data) => (data['resources'] as List<dynamic>? ?? <dynamic>[])
          .map((e) => LibraryResource.fromJson(e as Map<String, dynamic>))
          .toList(),
    );
  }

  Future<ApiResponse<List<LibraryResource>>> getRelevantResources() {
    return _request(
      'GET',
      '/library/relevant',
      parse: (data) => (data['relevant'] as List<dynamic>? ?? <dynamic>[])
          .map((e) => LibraryResource.fromJson(e as Map<String, dynamic>))
          .toList(),
    );
  }

  Future<ApiResponse<bool>> toggleBookmark(String fileId, bool bookmark) {
    return _request(
      bookmark ? 'POST' : 'DELETE',
      '/library/resources/$fileId/bookmark',
      parse: (_) => true,
    );
  }

  Future<ApiResponse<({List<NotificationItem> items, int unreadCount})>> getNotifications() {
    return _request(
      'GET',
      '/notifications',
      parse: (data) => (
        items: (data['notifications'] as List<dynamic>? ?? <dynamic>[])
            .map((e) => NotificationItem.fromJson(e as Map<String, dynamic>))
            .toList(),
        unreadCount: (data['unreadCount'] as num?)?.toInt() ?? 0,
      ),
    );
  }

  Future<ApiResponse<bool>> markNotificationRead(String id) {
    return _request('POST', '/notifications/$id/read', parse: (_) => true);
  }

  Future<ApiResponse<bool>> markAllNotificationsRead() {
    return _request('POST', '/notifications/read-all', parse: (_) => true);
  }

  Future<ApiResponse<String?>> getWhatsAppPhone() {
    return _request(
      'GET',
      '/whatsapp-link/status',
      parse: (data) {
        final acct = data['account'] as Map<String, dynamic>?;
        return acct?['phoneE164'] as String?;
      },
    );
  }

  Future<ApiResponse<bool>> requestWhatsAppOtp(String phoneNumber) {
    return _request(
      'POST',
      '/whatsapp-link/request-otp',
      body: <String, dynamic>{'phoneNumber': phoneNumber, 'channel': 'whatsapp'},
      parse: (_) => true,
    );
  }

  Future<ApiResponse<bool>> verifyWhatsAppOtp(String phoneNumber, String otp) {
    return _request(
      'POST',
      '/whatsapp-link/verify-otp',
      body: <String, dynamic>{'phoneNumber': phoneNumber, 'otp': otp},
      parse: (_) => true,
    );
  }

  Future<ApiResponse<List<PendingStudentItem>>> getPendingStudents() {
    return _request(
      'GET',
      '/approvals/students',
      parse: (data) => (data['pending'] as List<dynamic>? ?? <dynamic>[])
          .map((e) => PendingStudentItem.fromJson(e as Map<String, dynamic>))
          .toList(),
    );
  }

  Future<ApiResponse<bool>> decideStudentVerification(
    String enrollmentId,
    String decision,
  ) {
    return _request(
      'POST',
      '/approvals/students/$enrollmentId/decide',
      body: <String, dynamic>{'decision': decision},
      parse: (_) => true,
    );
  }
}
