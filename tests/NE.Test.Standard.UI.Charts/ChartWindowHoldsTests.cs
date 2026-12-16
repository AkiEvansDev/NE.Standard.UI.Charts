using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using Microsoft.Extensions.DependencyInjection;
using NE.Standard.UI.Abstractions.Binding;
using NE.Standard.UI.Abstractions.Binding.Addresses;
using NE.Standard.UI.Abstractions.Identity;
using NE.Standard.UI.Abstractions.Navigation;
using NE.Standard.UI.Application;
using NE.Standard.UI.Authoring.Components;
using NE.Standard.UI.Authoring.Views;
using NE.Standard.UI.Charts;
using NE.Standard.UI.Components.BuiltIns.Layouts;
using NE.Standard.UI.Controllers;
using NE.Standard.UI.Primitives.Annotations;
using NE.Standard.UI.Primitives.Binding;
using NE.Standard.UI.Shell.Hosting;
using NE.Standard.UI.Shell.Runtime;
using NE.Standard.UI.Shell.Sessions;
using NE.Standard.UI.Shell.Updates.Client;
using NE.Standard.UI.Shell.Updates.Server;
using NE.Standard.UI.Startup;
using NE.Standard.UI.Testing;
using Xunit;

namespace NE.Test.Standard.UI.Charts;

internal sealed partial class WindowController : UIControllerBase
{
    [RecursiveMember]
    public partial UIChartWindow? Zoomed { get; set; }

    [RecursiveMember]
    public partial UIChartWindow? Still { get; set; }
}

/// <summary>A chart the viewer zooms and one that moves no window, both bound to the controller's window.</summary>
internal sealed class WindowView : UIViewBase, IUIViewDefinition
{
    public static string ViewKey => "test.charts.window";

    // The binding before Zoomable, as an author may write it: the zoom still makes it two-way.
    protected override IVisualComponent CreateContent()
        => new ContainerComponent()
            .AddChild(new LineChartComponent("zoomed").SetX("X").AddSeries("value", null, "Value").BindVisibleRange(nameof(WindowController.Zoomed)).SetZoomable(true))
            .AddChild(new LineChartComponent("still").SetX("X").AddSeries("value", null, "Value").BindVisibleRange(nameof(WindowController.Still)));
}

/// <summary>
/// A chart's window as the server takes it from the page: only from a chart that moves one, and only with two finite ends, the near
/// one first.
/// </summary>
public sealed class ChartWindowHoldsTests
{
    private const string Route = "/window";

    [Fact]
    public async Task AZoomingChartTakesAWindowAndRefusesOneTheWrongWayRound()
    {
        await using UITestApp app = UITestApp.Create<WindowUIStartup>();
        (IUIHost host, RuntimeResolution resolution) = await AttachAsync(app);
        WindowController controller = Assert.IsType<WindowController>(resolution.Runtime!.Controller);

        _ = await WriteAsync(host, resolution, "zoomed", Window(2, 5));

        Assert.Equal(new UIChartWindow(2, 5), controller.Zoomed);

        _ = await WriteAsync(host, resolution, "zoomed", Window(9, 3));
        _ = await WriteAsync(host, resolution, "zoomed", Window(4, 4));

        Assert.Equal(new UIChartWindow(2, 5), controller.Zoomed);
    }

    [Fact]
    public async Task AChartThatMovesNoWindowRefusesOneThePageSends()
    {
        await using UITestApp app = UITestApp.Create<WindowUIStartup>();
        (IUIHost host, RuntimeResolution resolution) = await AttachAsync(app);
        WindowController controller = Assert.IsType<WindowController>(resolution.Runtime!.Controller);

        _ = await WriteAsync(host, resolution, "still", Window(2, 5));

        Assert.Null(controller.Still);
    }

    [Fact]
    public void TheWindowIsTwoWayOnlyWhileTheChartZoomsOrFollows()
    {
        LineChartComponent chart = new LineChartComponent().BindVisibleRange("Window");

        Assert.Equal(UIBindingMode.OneWay, ModeOf(chart));
        Assert.Equal(UIBindingMode.TwoWay, ModeOf(chart.SetFollowLatest(true)));
        Assert.Equal(UIBindingMode.OneWay, ModeOf(chart.SetFollowLatest(false)));
        Assert.Equal(UIBindingMode.TwoWay, ModeOf(chart.SetZoomable(true)));
    }

    private static UIBindingMode ModeOf(LineChartComponent chart)
    {
        foreach (UIBinding binding in chart.Bindings)
        {
            if (binding.Target == IChartComponent.VisibleRangeProperty)
                return binding.Mode;
        }

        throw new Xunit.Sdk.XunitException("The window is not bound.");
    }

    private static Dictionary<string, object?> Window(double from, double to)
        => new(StringComparer.Ordinal) { ["from"] = from, ["to"] = to };

    private static async Task<(IUIHost Host, RuntimeResolution Resolution)> AttachAsync(UITestApp app)
    {
        IUIHost host = app.Services.GetRequiredService<IUIHost>();
        UIViewResolution view = await host.ResolveViewAsync(
            new UINavigationRequest { Route = Route },
            new UserSessionInitData { ConnectionId = "window-page", ClientWindowId = "window-window" },
            cancellationToken: TestContext.Current.CancellationToken
        ).ConfigureAwait(false);
        RuntimeResolution resolution = await host.AttachRuntimeAsync(view, new UIInstance { Id = "window-page", WindowId = "window-window", Navigation = view.Navigation }, TestContext.Current.CancellationToken).ConfigureAwait(false);

        return (host, resolution);
    }

    private static Task<ServerChangeSet> WriteAsync(IUIHost host, RuntimeResolution resolution, string chartId, object value)
    {
        UIComponentId chart = resolution.ViewResolution.View.Graph.GetRequiredComponentId(chartId);

        return host.ProcessChangeSetAsync(
            resolution.Handle,
            new ClientChangeSet { Updates = [new ClientValueUIUpdate { Address = new UIPropertyAddress(chart, IChartComponent.VisibleRangeProperty, []), Value = value }] },
            TestContext.Current.CancellationToken
        );
    }

    private sealed class WindowUIStartup : UIStartupBase
    {
        protected override void ConfigureApplication(UIApplicationBuilder application)
            => application.Route<WindowView, WindowController>(Route);
    }
}
