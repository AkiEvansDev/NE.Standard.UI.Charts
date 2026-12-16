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

internal sealed partial class WindowCheckController : UIControllerBase
{
    [RecursiveMember]
    public partial UIChartWindow? Pie { get; set; }

    [RecursiveMember]
    public partial UIChartWindow? Radar { get; set; }

    [RecursiveMember]
    public partial UIChartWindow? Forced { get; set; }

    [RecursiveMember]
    public partial UIChartWindow? Following { get; set; }

    [RecursiveMember]
    public partial UIChartWindow? Spark { get; set; }
}

/// <summary>
/// Charts whose window the page may not move — a zooming pie, a following radar, a still line bound both ways by hand, a zooming
/// sparkline — beside a bar chart that follows the latest.
/// </summary>
internal sealed class WindowCheckView : UIViewBase, IUIViewDefinition
{
    public static string ViewKey => "test.charts.window-check";

    protected override IVisualComponent CreateContent()
        => new ContainerComponent()
            .AddChild(new PieChartComponent("pie").SetX("X").AddSeries("value", null, "Value").SetZoomable(true).BindVisibleRange(nameof(WindowCheckController.Pie)))
            .AddChild(new RadarChartComponent("radar").SetX("X").AddSeries("value", null, "Value").SetFollowLatest(true).BindVisibleRange(nameof(WindowCheckController.Radar)))
            .AddChild(new LineChartComponent("forced").SetX("X").AddSeries("value", null, "Value").Bind(IChartComponent.VisibleRangeProperty, nameof(WindowCheckController.Forced), mode: UIBindingMode.TwoWay))
            .AddChild(new BarChartComponent("following").SetX("X").AddSeries("value", null, "Value").SetFollowLatest(true).BindVisibleRange(nameof(WindowCheckController.Following)))
            .AddChild(new SparklineComponent("spark").SetX("X").AddSeries("value", null, "Value").SetZoomable(true).BindVisibleRange(nameof(WindowCheckController.Spark)));
}

/// <summary>
/// A chart takes the page's window only where its kind has one and it zooms or follows the latest, however the window is bound
/// (<see cref="IClientWriteCheckComponent"/>).
/// </summary>
public sealed class ChartWindowWriteCheckTests
{
    private const string Route = "/window-check";

    [Theory]
    [InlineData("pie")]
    [InlineData("radar")]
    [InlineData("forced")]
    [InlineData("spark")]
    public async Task AChartThatMovesNoWindowRefusesOneThePageSends(string chartId)
    {
        await using UITestApp app = UITestApp.Create<WindowCheckUIStartup>();
        (IUIHost host, RuntimeResolution resolution) = await AttachAsync(app);
        WindowCheckController controller = Assert.IsType<WindowCheckController>(resolution.Runtime!.Controller);

        _ = await WriteAsync(host, resolution, chartId, Window(2, 5));

        Assert.Null(controller.Pie);
        Assert.Null(controller.Radar);
        Assert.Null(controller.Forced);
        Assert.Null(controller.Spark);
    }

    [Fact]
    public async Task AFollowingBarChartTakesTheWindow()
    {
        await using UITestApp app = UITestApp.Create<WindowCheckUIStartup>();
        (IUIHost host, RuntimeResolution resolution) = await AttachAsync(app);
        WindowCheckController controller = Assert.IsType<WindowCheckController>(resolution.Runtime!.Controller);

        _ = await WriteAsync(host, resolution, "following", Window(2, 5));

        Assert.Equal(new UIChartWindow(2, 5), controller.Following);
    }

    [Fact]
    public void AKindWithNoWindowBindsItOneWayWhateverItSets()
    {
        Assert.Equal(UIBindingMode.OneWay, ModeOf(new PieChartComponent().SetZoomable(true).BindVisibleRange("Window")));
        Assert.Equal(UIBindingMode.OneWay, ModeOf(new ShareBarComponent().SetFollowLatest(true).BindVisibleRange("Window")));
        Assert.Equal(UIBindingMode.OneWay, ModeOf(new RadarChartComponent().SetZoomable(true).BindVisibleRange("Window")));
        Assert.Equal(UIBindingMode.OneWay, ModeOf(new SparklineComponent().SetZoomable(true).BindVisibleRange("Window")));
        Assert.Equal(UIBindingMode.TwoWay, ModeOf(new SparklineComponent().SetFollowLatest(true).BindVisibleRange("Window")));
        Assert.Equal(UIBindingMode.TwoWay, ModeOf(new ScatterChartComponent().SetZoomable(true).BindVisibleRange("Window")));
    }

    private static UIBindingMode ModeOf(IVisualComponent chart)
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
            new UserSessionInitData { ConnectionId = "window-check-page", ClientWindowId = "window-check-window" },
            cancellationToken: TestContext.Current.CancellationToken
        ).ConfigureAwait(false);
        RuntimeResolution resolution = await host.AttachRuntimeAsync(view, new UIInstance { Id = "window-check-page", WindowId = "window-check-window", Navigation = view.Navigation }, TestContext.Current.CancellationToken).ConfigureAwait(false);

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

    private sealed class WindowCheckUIStartup : UIStartupBase
    {
        protected override void ConfigureApplication(UIApplicationBuilder application)
            => application.Route<WindowCheckView, WindowCheckController>(Route);
    }
}
