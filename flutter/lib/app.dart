import 'package:material_ui/material_ui.dart';
import 'package:shadcn_ui/shadcn_ui.dart';

import 'app_controller.dart';
import 'theme/freehands_theme.dart';
import 'ui/shell/app_shell.dart';
import 'ui/splash/splash_screen.dart';

/// Makes the controller available to the tree without threading it through
/// every widget.
class FreeHandsScope extends InheritedNotifier<FreeHandsController> {
  const FreeHandsScope({
    super.key,
    required FreeHandsController controller,
    required super.child,
  }) : super(notifier: controller);

  static FreeHandsController of(BuildContext context) {
    final scope =
        context.dependOnInheritedWidgetOfExactType<FreeHandsScope>();
    assert(scope != null, 'FreeHandsScope is missing above this widget');
    return scope!.notifier!;
  }
}

class FreeHandsApp extends StatefulWidget {
  const FreeHandsApp({
    super.key,
    required this.controller,
    this.baseUrl = '',
    this.sessionApiKey = '',
    this.showSplash = true,
  });

  final FreeHandsController controller;
  final String baseUrl;
  final String sessionApiKey;
  final bool showSplash;

  @override
  State<FreeHandsApp> createState() => _FreeHandsAppState();
}

class _FreeHandsAppState extends State<FreeHandsApp> {
  late bool _splashDone = !widget.showSplash;

  @override
  void initState() {
    super.initState();
    if (!_splashDone) {
      // Warm the list while the splash plays so the shell opens populated.
      WidgetsBinding.instance.addPostFrameCallback((_) {
        widget.controller.refresh();
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: widget.controller,
      builder: (context, _) {
        final palette = widget.controller.palette;
        return FreeHandsScope(
          controller: widget.controller,
          child: ShadApp(
            title: 'FreeHands',
            theme: shadThemeFor(palette),
            materialThemeBuilder: (context, _) => materialThemeFor(palette),
            home: AnimatedSwitcher(
              duration: const Duration(milliseconds: 320),
              child: _splashDone
                  ? AppShell(
                      key: const ValueKey('shell'),
                      controller: widget.controller,
                      initialBaseUrl: widget.baseUrl,
                      initialSessionKey: widget.sessionApiKey,
                    )
                  : SplashScreen(
                      key: const ValueKey('splash'),
                      palette: palette,
                      onFinished: () => setState(() => _splashDone = true),
                    ),
            ),
          ),
        );
      },
    );
  }
}
