class UserProfile {
  final String id;
  final String email;
  final String name;
  final String role;
  final String? photoUrl;

  const UserProfile({
    required this.id,
    required this.email,
    required this.name,
    required this.role,
    this.photoUrl,
  });

  factory UserProfile.fromJson(Map<String, dynamic> json) {
    return UserProfile(
      id: json['id'] as String? ?? '',
      email: json['email'] as String? ?? '',
      name: json['name'] as String? ?? 'User',
      role: json['role'] as String? ?? 'student',
      photoUrl: json['photoUrl'] as String?,
    );
  }
}

class TimetableSubject {
  final String id;
  final String name;
  final String code;
  final String hexColor;

  const TimetableSubject({
    required this.id,
    required this.name,
    required this.code,
    required this.hexColor,
  });

  factory TimetableSubject.fromJson(Map<String, dynamic> json) {
    final slot = json['colorSlot'] as Map<String, dynamic>?;
    return TimetableSubject(
      id: json['id'] as String? ?? '',
      name: json['name'] as String? ?? 'Subject',
      code: json['code'] as String? ?? '',
      hexColor: slot?['hexColor'] as String? ?? '#0D9488',
    );
  }
}

/// Timetable cell DTO. Intentionally omits room numbers per AGENTS.md §8.
class TimetableCell {
  final String id;
  final int dayOfWeek;
  final String startsAt;
  final String endsAt;
  final TimetableSubject subject;

  const TimetableCell({
    required this.id,
    required this.dayOfWeek,
    required this.startsAt,
    required this.endsAt,
    required this.subject,
  });

  factory TimetableCell.fromJson(Map<String, dynamic> json) {
    return TimetableCell(
      id: json['id'] as String? ?? '',
      dayOfWeek: (json['dayOfWeek'] as num?)?.toInt() ?? 1,
      startsAt: json['startsAt'] as String? ?? '',
      endsAt: json['endsAt'] as String? ?? '',
      subject: TimetableSubject.fromJson(
        (json['subject'] as Map<String, dynamic>?) ?? <String, dynamic>{},
      ),
    );
  }
}

class CurrentNextClasses {
  final TimetableCell? currentClass;
  final TimetableCell? nextClass;

  const CurrentNextClasses({this.currentClass, this.nextClass});

  factory CurrentNextClasses.fromJson(Map<String, dynamic> json) {
    final currentRaw = json['currentClass'] as Map<String, dynamic>?;
    final nextRaw = json['nextClass'] as Map<String, dynamic>?;
    return CurrentNextClasses(
      currentClass: currentRaw == null ? null : TimetableCell.fromJson(currentRaw),
      nextClass: nextRaw == null ? null : TimetableCell.fromJson(nextRaw),
    );
  }
}

class EventItem {
  final String id;
  final String title;
  final String? description;
  final String type;
  final String status;
  final String? location;
  final bool isPostponed;
  final String startsAt;

  const EventItem({
    required this.id,
    required this.title,
    this.description,
    required this.type,
    required this.status,
    this.location,
    required this.isPostponed,
    required this.startsAt,
  });

  factory EventItem.fromJson(Map<String, dynamic> json) {
    return EventItem(
      id: json['id'] as String? ?? '',
      title: json['title'] as String? ?? '',
      description: json['description'] as String?,
      type: json['type'] as String? ?? 'academic',
      status: json['status'] as String? ?? 'published',
      location: json['location'] as String?,
      isPostponed: json['isPostponed'] as bool? ?? false,
      startsAt: json['startsAt'] as String? ?? '',
    );
  }
}

class LibraryResource {
  final String id;
  final String originalName;
  final String? generatedName;
  final String? category;
  final String? subjectName;
  final String? moduleName;
  final int version;
  final bool isBookmarked;

  const LibraryResource({
    required this.id,
    required this.originalName,
    this.generatedName,
    this.category,
    this.subjectName,
    this.moduleName,
    required this.version,
    required this.isBookmarked,
  });

  factory LibraryResource.fromJson(Map<String, dynamic> json) {
    return LibraryResource(
      id: json['id'] as String? ?? '',
      originalName: json['originalName'] as String? ?? 'Document',
      generatedName: json['generatedName'] as String?,
      category: json['category'] as String?,
      subjectName: json['subjectName'] as String?,
      moduleName: json['moduleName'] as String?,
      version: (json['version'] as num?)?.toInt() ?? 1,
      isBookmarked: json['isBookmarked'] as bool? ?? false,
    );
  }
}

class NotificationItem {
  final String id;
  final String type;
  final String title;
  final String body;
  final String? readAt;
  final String createdAt;

  const NotificationItem({
    required this.id,
    required this.type,
    required this.title,
    required this.body,
    this.readAt,
    required this.createdAt,
  });

  factory NotificationItem.fromJson(Map<String, dynamic> json) {
    return NotificationItem(
      id: json['id'] as String? ?? '',
      type: json['type'] as String? ?? 'system',
      title: json['title'] as String? ?? '',
      body: json['body'] as String? ?? '',
      readAt: json['readAt'] as String?,
      createdAt: json['createdAt'] as String? ?? '',
    );
  }
}

class PendingStudentItem {
  final String enrollmentId;
  final String studentName;
  final String? rollNumber;
  final String sectionName;

  const PendingStudentItem({
    required this.enrollmentId,
    required this.studentName,
    this.rollNumber,
    required this.sectionName,
  });

  factory PendingStudentItem.fromJson(Map<String, dynamic> json) {
    return PendingStudentItem(
      enrollmentId: json['enrollmentId'] as String? ?? '',
      studentName: json['studentName'] as String? ?? '',
      rollNumber: json['rollNumber'] as String?,
      sectionName: json['sectionName'] as String? ?? '',
    );
  }
}
